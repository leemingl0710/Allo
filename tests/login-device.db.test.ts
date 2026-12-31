import { PrismaClient } from "@prisma/client";
import bcrypt from "bcryptjs";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { KNOWN_DEVICE_COOKIE, knownDeviceId, readKnownDevice } from "@/lib/known-device";
import { loginAccountRule, loginCodeAccountRule, loginCodeMailRule } from "@/lib/rate-limit";

/**
 * 계정 보호 중에 이메일 인증번호로 새 기기를 등록하고 로그인하는 흐름을 실제 DB 기록으로 확인한다 (메일은 보내지 않는다).
 *   TEST_DATABASE_URL=postgresql://allo:allo@localhost:5433/<DB> npx vitest run tests/login-device.db.test.ts
 */
const url = process.env.TEST_DATABASE_URL;
if (url && !["localhost", "127.0.0.1"].includes(new URL(url).hostname)) throw new Error("TEST_DATABASE_URL은 로컬 DB만 쓸 수 있습니다.");

type Authorize = (raw: Record<string, string>, request: Request) => Promise<{ id: string } | null>;
const state = vi.hoisted(() => ({
  ip: "",
  cookies: new Map<string, string>(),
  after: [] as (() => Promise<unknown>)[],
  codes: [] as { to: string; code: string }[],
  authorize: undefined as unknown,
  mailUp: true,
}));
vi.mock("server-only", () => ({}));
vi.mock("next/headers", () => ({
  headers: async () => new Headers({ "x-forwarded-for": state.ip }),
  cookies: async () => ({
    get: (name: string) => (state.cookies.has(name) ? { value: state.cookies.get(name) } : undefined),
    set: (name: string, value: string) => void state.cookies.set(name, value),
  }),
}));
vi.mock("next/navigation", () => ({ redirect: vi.fn() }));
vi.mock("next/server", () => ({ after: (fn: () => Promise<unknown>) => void state.after.push(fn) }));
// next-auth는 vitest에서 next/server를 찾지 못한다. 설정에 넘긴 authorize만 꺼내 쓴다
vi.mock("next-auth", async () => ({
  ...(await import("@auth/core/errors")),
  default: (config: { providers: { authorize: unknown }[] }) => {
    state.authorize = config.providers[0].authorize;
    return {};
  },
}));
vi.mock("next-auth/providers/credentials", () => ({ default: (options: unknown) => options }));
vi.mock("@/lib/email", () => ({
  MailAccountError: class extends Error {},
  MailRecipientError: class extends Error {},
  MailUncertainError: class extends Error {},
  mailConfigured: () => state.mailUp,
  sendsRealMail: () => false,
  sendMail: async (mail: { to: string; code: string }) => void state.codes.push(mail),
  verificationMail: (to: string, code: string) => ({ to, code }),
}));

describe.skipIf(!url)("계정 보호 중 새 기기 로그인 (DB)", () => {
  let db: PrismaClient;
  let requestLoginCode: typeof import("@/server/actions/auth").requestLoginCode;
  let user: { id: string; sessionVersion: number };
  const email = "owner@ldt.test";
  const password = "password123!";
  const compare = vi.spyOn(bcrypt, "compare");

  const clean = async () => {
    await db.user.deleteMany({ where: { email: { endsWith: "@ldt.test" } } });
    await db.emailVerification.deleteMany({ where: { email: { endsWith: "@ldt.test" } } });
    await db.rateLimitHit.deleteMany({ where: { key: { in: [loginAccountRule("nobody@ldt.test").key, loginCodeMailRule(email).key] } } });
  };
  beforeAll(async () => {
    db = new PrismaClient({ datasourceUrl: url });
    (globalThis as unknown as { prisma?: PrismaClient }).prisma = db;
    ({ requestLoginCode } = await import("@/server/actions/auth"));
  });
  beforeEach(async () => {
    await clean();
    state.ip = `2001:db8:${[0, 0].map(() => Math.floor(Math.random() * 0xffff).toString(16)).join(":")}::1`;
    state.cookies.clear();
    state.mailUp = true;
    state.after = [];
    state.codes = [];
    user = await db.user.create({ data: { username: "ldtowner", name: "주인", email, passwordHash: await bcrypt.hash(password, 4), emailVerifiedAt: new Date() } });
    await protect(user.id);
    compare.mockClear();
  });
  afterAll(async () => {
    if (!db) return;
    await clean();
    await db.$disconnect();
  });

  /** 계정 전체 제한을 채운다 */
  const protect = (account: string) => db.rateLimitHit.createMany({ data: Array.from({ length: 50 }, () => ({ key: loginAccountRule(account).key })) });
  /** 응답 뒤에 할 일을 (그 안에서 다시 예약한 것까지) 모두 끝낸다 */
  const flush = async () => {
    while (state.after.length) await state.after.shift()!();
  };
  const request = async (login = email) => {
    const res = await requestLoginCode(login);
    await flush();
    if (!res.ok || !res.data) throw new Error("요청 실패");
    return { data: res.data.id, down: res.data.down };
  };
  const login = (extra: Record<string, string> = {}) =>
    (state.authorize as Authorize)({ login: email, password, ...extra }, new Request("http://localhost", { headers: { "x-forwarded-for": state.ip } }));
  const wrongOf = (code: string) => (code === "000000" ? "111111" : "000000");
  const rejected = { notice: expect.stringMatching(/^인증번호가 올바르지 않거나 만료되었습니다/), needsCode: true };

  it("인증번호가 없으면 비밀번호를 확인하지 않고 인증번호가 필요하다고 알린다", async () => {
    await expect(login()).rejects.toMatchObject({ notice: expect.stringMatching(/^로그인 시도가 너무 많습니다/), needsCode: true });
    await expect(login({ login: "nobody@ldt.test", code: "123456", codeId: "x" })).resolves.toBeNull(); // 보호 중이 아니면 번호는 보지 않는다
    expect(compare).toHaveBeenCalledTimes(1);
  });

  it("맞는 인증번호와 비밀번호면 로그인하고, 기기를 등록하고, 번호를 소모한다", async () => {
    const { data: codeId } = await request();
    expect(state.codes).toHaveLength(1);
    const { to, code } = state.codes[0];
    expect(to).toBe(email);
    expect(await login({ code, codeId })).toMatchObject({ id: user.id });
    expect(knownDeviceId(await readKnownDevice(state.cookies.get(KNOWN_DEVICE_COOKIE)), user)).toBeTruthy();
    expect(await db.emailVerification.count({ where: { email } })).toBe(0);
    // 등록한 기기는 번호 없이 로그인한다
    expect(await login()).toMatchObject({ id: user.id });
    // 다른 기기에서 같은 번호를 다시 쓸 수 없다
    state.cookies.clear();
    compare.mockClear();
    await expect(login({ code, codeId })).rejects.toMatchObject(rejected);
    expect(compare).not.toHaveBeenCalled();
  });

  it("같은 번호를 동시에 내도 한 번만 로그인된다", async () => {
    const { data: codeId } = await request();
    const { code } = state.codes[0];
    const results = await Promise.allSettled(Array.from({ length: 3 }, () => login({ code, codeId })));
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
  });

  it("틀린 인증번호는 비밀번호를 확인하지 않고 시도 횟수로 센다. 5번을 넘기면 맞는 번호도 받지 않는다", async () => {
    const { data: codeId } = await request();
    const { code } = state.codes[0];
    for (let i = 1; i <= 5; i++) {
      await expect(login({ code: wrongOf(code), codeId })).rejects.toMatchObject(rejected);
      expect((await db.emailVerification.findUniqueOrThrow({ where: { id: codeId } })).attempts).toBe(i);
    }
    await expect(login({ code, codeId })).rejects.toMatchObject(rejected);
    expect(compare).not.toHaveBeenCalled();
    expect(state.cookies.size).toBe(0);
  });

  it("번호가 맞아도 비밀번호가 틀리면 시도 횟수로 세고, 같은 번호로 다시 할 수 있다", async () => {
    const { data: codeId } = await request();
    const { code } = state.codes[0];
    for (let i = 0; i < 4; i++) expect(await login({ password: "wrong", code, codeId })).toBeNull();
    expect(await login({ code, codeId })).toMatchObject({ id: user.id });
  });

  it("만료된 번호와 요청하지 않은 브라우저가 낸 번호는 받지 않는다", async () => {
    const { data: codeId } = await request();
    const { code } = state.codes[0];
    await expect(login({ code, codeId: "other" })).rejects.toMatchObject(rejected);
    await db.emailVerification.update({ where: { id: codeId }, data: { expiresAt: new Date(Date.now() - 1000) } });
    await expect(login({ code, codeId })).rejects.toMatchObject(rejected);
    expect(compare).not.toHaveBeenCalled();
  });

  it("다른 브라우저가 먼저 요청했거나 시도를 다 썼어도, 새로 요청하면 이미 보낸 번호로 로그인한다", async () => {
    const { data: first } = await request();
    const { code } = state.codes[0];
    for (let i = 0; i < 5; i++) await expect(login({ code: wrongOf(code), codeId: first })).rejects.toMatchObject(rejected);
    const { data: mine } = await request();
    expect(state.codes).toHaveLength(1); // 5분 안에는 새로 보내지 않는다
    await expect(login({ code: "", codeId: mine })).rejects.toMatchObject({ needsCode: true });
    await expect(login({ code: wrongOf(code), codeId: mine })).rejects.toMatchObject(rejected);
    expect(await login({ code, codeId: mine })).toMatchObject({ id: user.id });
    expect(await db.emailVerification.count({ where: { email } })).toBe(0);
  });

  it("5분이 지나면 새 번호를 보내고, 만료되지 않은 이전 번호도 쓸 수 있다", async () => {
    const { data: first } = await request();
    await db.emailVerification.updateMany({ where: { email }, data: { createdAt: new Date(Date.now() - 5 * 60_000) } });
    await request();
    expect(state.codes).toHaveLength(2);
    expect(await login({ code: state.codes[1].code, codeId: first })).toMatchObject({ id: user.id });
  });

  it.each([
    ["한 시간에 5통", 5, 0],
    ["하루에 10통", 10, 2 * 60 * 60_000],
  ])("새 번호는 계정마다 %s까지만 보내고, 넘으면 메일 없이 같은 응답을 준다", async (_, max, age) => {
    const later = () => db.emailVerification.updateMany({ where: { email }, data: { createdAt: new Date(Date.now() - 5 * 60_000) } });
    const { key } = loginCodeMailRule(email);
    await db.rateLimitHit.createMany({ data: Array.from({ length: max - 1 }, () => ({ key, createdAt: new Date(Date.now() - age) })) });
    const sent = await requestLoginCode(email);
    await flush();
    expect(state.codes).toHaveLength(1); // 상한까지는 보낸다
    await later();
    const over = await requestLoginCode(email);
    await flush();
    expect(state.codes).toHaveLength(1);
    expect(await db.rateLimitHit.count({ where: { key } })).toBe(max);
    const missing = await requestLoginCode("nobody@ldt.test");
    const same = { ok: true, data: { id: expect.stringMatching(/^[0-9a-f-]{36}$/), down: null } };
    for (const res of [sent, over, missing]) expect(res).toEqual(same);
    // 이미 받은 번호는 그대로 쓸 수 있다
    expect(await login({ code: state.codes[0].code, codeId: over.ok ? over.data!.id : "" })).toMatchObject({ id: user.id });
  });

  it("맞는 번호로 비밀번호를 확인하는 횟수는 요청과 IP가 달라도 계정마다 제한하고, 틀린 번호는 그 횟수에 넣지 않는다", async () => {
    const net = state.ip.split(":").slice(0, 3).join(":"); // 실행마다 다른 대역, n마다 다른 /64
    const ip = (n: number) => void (state.ip = `${net}:${n}::1`);
    await request();
    const { code } = state.codes[0];
    for (let i = 0; i < 3; i++) {
      ip(i + 1);
      const { data: codeId } = await request();
      if (i === 0) for (let j = 0; j < 5; j++) await expect(login({ code: wrongOf(code), codeId })).rejects.toMatchObject(rejected);
      else for (let j = 0; j < 5; j++) expect(await login({ password: "wrong", code, codeId })).toBeNull();
    }
    ip(4);
    const { data: codeId } = await request();
    compare.mockClear();
    await expect(login({ code, codeId })).rejects.toMatchObject({ notice: expect.stringMatching(/^로그인 시도가 너무 많습니다/) });
    expect(compare).not.toHaveBeenCalled();
  });

  it("메일을 보낼 수 없는 동안에는 계정과 상관없이 알리고, 이미 받은 번호로는 로그인할 수 있다", async () => {
    await request();
    state.mailUp = false;
    const { data: codeId, down } = await request();
    expect(down).toMatch(/^인증 메일을 보낼 수 없습니다/);
    expect((await request("nobody@ldt.test")).down).toBe(down);
    expect(await login({ code: state.codes[0].code, codeId })).toMatchObject({ id: user.id });
  });

  it("인증번호를 내는 횟수는 계정마다 전체 상한이 있다", async () => {
    const { data: codeId } = await request();
    await db.rateLimitHit.createMany({ data: Array.from({ length: 2000 }, () => ({ key: loginCodeAccountRule(user.id).key })) });
    await expect(login({ code: state.codes[0].code, codeId })).rejects.toMatchObject({ notice: expect.stringMatching(/^로그인 시도가 너무 많습니다/) });
    expect(compare).not.toHaveBeenCalled();
  });

  it("요청한 순간에 보호가 풀려 있어 새로 보내지 않았어도, 이미 받은 번호를 쓸 수 있다", async () => {
    await request();
    await db.rateLimitHit.deleteMany({ where: { key: loginAccountRule(user.id).key } });
    const { data: codeId } = await request();
    expect(state.codes).toHaveLength(1);
    await protect(user.id);
    expect(await login({ code: state.codes[0].code, codeId })).toMatchObject({ id: user.id });
  });

  it("인증번호를 넣어도 IP별 제한은 그대로 센다", async () => {
    const { data: codeId } = await request();
    for (let i = 0; i < 10; i++) await expect(login({ code: "abc", codeId })).rejects.toMatchObject(rejected);
    await expect(login({ code: state.codes[0].code, codeId })).rejects.toMatchObject({ notice: expect.stringMatching(/^로그인 시도가 너무 많습니다/), needsCode: false });
  });

  it("번호 요청의 응답은 계정이 있든 없든, 보호 중이든 아니든, 재요청 대기 중이든 같고 메일은 보호 중인 계정에만 간다", async () => {
    const other = await db.user.create({ data: { username: "ldtother", name: "다른", email: "other@ldt.test", passwordHash: "x", emailVerifiedAt: new Date() } });
    await protect("nobody@ldt.test");
    const uuid = { ok: true, data: { id: expect.stringMatching(/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/), down: null } };
    for (const who of [email, email, "ldtowner", other.email, "nobody@ldt.test"]) {
      expect(await requestLoginCode(who)).toEqual(uuid);
      await flush();
    }
    expect(state.codes.map((c) => c.to)).toEqual([email]);
    // 없는 계정도 번호를 냈을 때의 안내가 같다
    await expect(login({ login: "nobody@ldt.test", code: "123456", codeId: "x" })).rejects.toMatchObject(rejected);
  });

  it("번호 요청은 계정과 상관없이 IP별로 제한한다", async () => {
    for (let i = 0; i < 10; i++) expect((await requestLoginCode(`n${i}@ldt.test`)).ok).toBe(true);
    for (const who of [email, "nobody@ldt.test"])
      expect(await requestLoginCode(who)).toEqual({ ok: false, error: expect.stringMatching(/^요청이 너무 많습니다/) });
    await flush();
  });
});
