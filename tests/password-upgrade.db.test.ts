import { PrismaClient } from "@prisma/client";
import bcrypt from "bcryptjs";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { hashPassword, verifyPassword } from "@/lib/password-hash";
import { currentPasswordRules } from "@/lib/rate-limit";

/**
 * 예전 bcrypt 해시가 비밀번호를 확인할 때 argon2id로 바뀌는지, 가입 · 변경이 argon2id로 저장하는지 실제 DB에서 확인한다.
 *   TEST_DATABASE_URL=postgresql://allo:allo@localhost:5433/<DB> npx vitest run tests/password-upgrade.db.test.ts
 */
const url = process.env.TEST_DATABASE_URL;
if (url && !["localhost", "127.0.0.1"].includes(new URL(url).hostname)) throw new Error("TEST_DATABASE_URL은 로컬 DB만 쓸 수 있습니다.");

type Authorize = (raw: Record<string, string>, request: Request) => Promise<{ id: string; sessionVersion: number } | null>;
const state = vi.hoisted(() => ({
  ip: "",
  uid: "",
  cookies: new Map<string, string>(),
  after: [] as (() => unknown)[],
  authorize: undefined as unknown,
}));
vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("next/headers", () => ({
  headers: async () => new Headers({ "x-forwarded-for": state.ip }),
  cookies: async () => ({
    get: (name: string) => (state.cookies.has(name) ? { value: state.cookies.get(name) } : undefined),
    set: (name: string, value: string) => void state.cookies.set(name, value),
  }),
}));
vi.mock("next/navigation", () => ({ redirect: vi.fn() }));
vi.mock("next/server", () => ({ after: (fn: () => unknown) => void state.after.push(fn) }));
// next-auth는 vitest에서 next/server를 찾지 못한다. 설정에 넘긴 authorize만 꺼내 쓴다
vi.mock("next-auth", async () => ({
  ...(await import("@auth/core/errors")),
  default: (config: { providers: { authorize: unknown }[] }) => {
    state.authorize = config.providers[0].authorize;
    return { signIn: async () => {} };
  },
}));
vi.mock("next-auth/providers/credentials", () => ({ default: (options: unknown) => options }));
// 로그인은 실제 코드로 확인하고, 세션이 필요한 함수만 바꾼다
vi.mock("@/auth", async (original) => {
  const { db } = await import("@/lib/db");
  return {
    ...(await original<typeof import("@/auth")>()),
    requireUser: () => db.user.findUniqueOrThrow({ where: { id: state.uid } }),
    reissueSession: async () => {},
  };
});
vi.mock("@/lib/verification", async (original) => ({
  ...(await original<typeof import("@/lib/verification")>()),
  checkCode: async () => "code",
  consumeCode: async () => {},
}));

describe.skipIf(!url)("비밀번호 해시 갱신 (DB)", () => {
  let db: PrismaClient;
  let bcryptHash: string;
  const id = "put_u";
  const email = "owner@put.test";
  const password = "password123!";

  const clean = async () => {
    await db.user.deleteMany({ where: { email: { endsWith: "@put.test" } } });
    await db.rateLimitHit.deleteMany({ where: { key: { in: currentPasswordRules(id).map((r) => r.key) } } });
  };
  beforeAll(async () => {
    db = new PrismaClient({ datasourceUrl: url });
    (globalThis as unknown as { prisma?: PrismaClient }).prisma = db;
    bcryptHash = await bcrypt.hash(password, 4);
    await import("@/auth");
  });
  beforeEach(async () => {
    await clean();
    state.ip = `2001:db8:${[0, 0].map(() => Math.floor(Math.random() * 0xffff).toString(16)).join(":")}::1`;
    state.uid = id;
    state.cookies.clear();
    state.after = [];
    await db.user.create({ data: { id, email, name: "주인", passwordHash: bcryptHash, sessionVersion: 3 } });
  });
  afterAll(async () => {
    if (!db) return;
    await clean();
    await db.$disconnect();
  });

  /** 응답 뒤에 할 일을 모두 끝낸다 */
  const flush = async () => {
    while (state.after.length) await state.after.shift()!();
  };
  const login = (pw = password, who = email) =>
    (state.authorize as Authorize)({ login: who, password: pw }, new Request("http://localhost", { headers: { "x-forwarded-for": state.ip } }));
  const stored = () => db.user.findUniqueOrThrow({ where: { id }, select: { passwordHash: true, sessionVersion: true } });
  const fresh = (pw: string, hash: string) => expect(verifyPassword(pw, hash)).resolves.toEqual({ ok: true, needsRehash: false });

  it("bcrypt 계정이 로그인하면 argon2id로 바꾸고 세션 번호는 그대로 둔다", async () => {
    expect(await login()).toMatchObject({ id, sessionVersion: 3 });
    await flush();
    const after = await stored();
    await fresh(password, after.passwordHash);
    expect(after.sessionVersion).toBe(3);
    // 바뀐 해시로도 로그인하고, 다시 바꾸지는 않는다
    expect(await login()).toMatchObject({ id });
    await flush();
    expect(await stored()).toEqual(after);
  });

  it("비밀번호가 틀리거나 계정이 없으면 로그인하지 못하고 해시도 그대로다", async () => {
    expect(await login("wrong-pass1")).toBeNull();
    expect(await login(password, "nobody@put.test")).toBeNull();
    await flush();
    expect((await stored()).passwordHash).toBe(bcryptHash);
  });

  it("확인한 뒤에 비밀번호가 바뀌었으면 덮어쓰지 않는다", async () => {
    expect(await login()).toMatchObject({ id });
    const changed = await hashPassword("newpassword1!");
    await db.user.update({ where: { id }, data: { passwordHash: changed } });
    await flush();
    expect((await stored()).passwordHash).toBe(changed);
  });

  it("새 해시를 저장하지 못해도 로그인은 되고, 오류 이름만 남긴다", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    const update = vi.spyOn(db.user, "updateMany").mockRejectedValue(new Error(`secret ${email}`));
    try {
      expect(await login()).toMatchObject({ id });
      await flush();
      expect(update).toHaveBeenCalledTimes(1);
      expect(error.mock.calls).toEqual([["비밀번호 해시 갱신 실패:", "Error"]]);
    } finally {
      update.mockRestore();
      error.mockRestore();
    }
    expect((await stored()).passwordHash).toBe(bcryptHash);
  });

  it("현재 비밀번호를 확인할 때도 바꾼다", async () => {
    const { verifyCurrentPassword } = await import("@/server/attempts");
    await expect(verifyCurrentPassword(id, "wrong-pass1", "틀림")).rejects.toThrow("틀림");
    await flush();
    expect((await stored()).passwordHash).toBe(bcryptHash);
    await verifyCurrentPassword(id, password, "틀림");
    await flush();
    await fresh(password, (await stored()).passwordHash);
  });

  it("비밀번호를 바꾸면 새 비밀번호를 argon2id로 저장한다", async () => {
    const { changePassword } = await import("@/server/actions/profile");
    expect(await changePassword({ currentPassword: password, newPassword: "newpassword1!" })).toMatchObject({ ok: true });
    await flush();
    const after = await stored();
    await fresh("newpassword1!", after.passwordHash);
    expect(after.sessionVersion).toBe(4);
  });

  it("가입하면 argon2id로 저장한다", async () => {
    const { signupAction } = await import("@/server/actions/auth");
    const form = new FormData();
    const fields = { username: "putnewuser", name: "새사람", email: "new@put.test", password, passwordConfirm: password, code: "123456", accountType: "PERSONAL" };
    for (const [k, v] of Object.entries(fields)) form.set(k, v);
    expect(await signupAction(undefined, form)).toBeUndefined();
    await fresh(password, (await db.user.findUniqueOrThrow({ where: { email: "new@put.test" } })).passwordHash);
  });
});
