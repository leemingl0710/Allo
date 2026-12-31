import { PrismaClient } from "@prisma/client";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * 인증 메일 요청 제한이 실제 DB의 잠금·트랜잭션에서도 맞는지 확인한다 (메일은 보내지 않는다).
 * 메일 요청 제한 기록을 모두 지우므로 TEST_DATABASE_URL을 직접 준 때만, 그리고 로컬 DB에서만 돈다.
 *   TEST_DATABASE_URL=postgresql://allo:allo@localhost:5433/<DB> npx vitest run tests/verification.db.test.ts
 */
const url = process.env.TEST_DATABASE_URL;
if (url && !["localhost", "127.0.0.1"].includes(new URL(url).hostname)) throw new Error("TEST_DATABASE_URL은 로컬 DB만 쓸 수 있습니다.");

const state = vi.hoisted(() => ({ ip: "", after: [] as (() => Promise<unknown>)[] }));
vi.mock("server-only", () => ({}));
vi.mock("next/headers", () => ({ headers: async () => new Headers({ "x-forwarded-for": state.ip }) }));
vi.mock("next/server", () => ({ after: (fn: () => Promise<unknown>) => void state.after.push(fn) }));
vi.mock("@/lib/email", () => ({
  MailAccountError: class extends Error {},
  MailRecipientError: class extends Error {},
  MailUncertainError: class extends Error {},
  mailConfigured: () => true,
  sendsRealMail: () => true,
  sendMail: vi.fn(),
  verificationMail: () => ({}),
}));

describe.skipIf(!url)("인증 메일 요청 제한 (DB)", () => {
  let db: PrismaClient;
  let issueCode: typeof import("@/lib/verification").issueCode;
  let deleteExpiredVerifications: typeof import("@/lib/verification").deleteExpiredVerifications;
  let email: typeof import("@/lib/email");

  beforeAll(async () => {
    db = new PrismaClient({ datasourceUrl: url });
    (globalThis as unknown as { prisma?: PrismaClient }).prisma = db;
    ({ issueCode, deleteExpiredVerifications } = await import("@/lib/verification"));
    email = await import("@/lib/email");
  });
  // 다른 DB 테스트 파일과 동시에 돌므로 메일 제한의 기록만 지우고 센다
  const failures = { key: { contains: "fail-" } };
  const requests = { OR: ["ip:", "user:", "mail:"].map((kind) => ({ key: { startsWith: kind } })), NOT: failures };
  const clean = async () => {
    await db.rateLimitHit.deleteMany({ where: { OR: [requests, failures] } });
    await db.emailVerification.deleteMany({ where: { email: { endsWith: "@vdt.test" } } });
  };
  beforeEach(async () => {
    await clean();
    state.after = [];
    vi.spyOn(console, "error").mockImplementation(() => {});
  });
  afterAll(async () => {
    if (!db) return;
    await clean();
    await db.$disconnect();
  });

  /** 서로 다른 IP와 주소에서 한꺼번에 n번 요청하고, 받아들인 수를 돌려준다 */
  const burst = async (tag: string, n: number) => {
    const results = [];
    for (let i = 0; i < n; i++) {
      state.ip = `203.0.113.${i + 1}`;
      results.push(issueCode(`${tag}${i}@vdt.test`, "SIGNUP"));
      await Promise.resolve(); // headers()를 읽은 뒤 다음 IP로 바꾼다
    }
    return (await Promise.allSettled(results)).filter((r) => r.status === "fulfilled").length;
  };
  const flush = () => Promise.all(state.after.splice(0).map((fn) => fn()));
  const total = () => db.rateLimitHit.count({ where: { key: "mail:total" } });

  it("장애 동안 전체 한도까지 찬 요청이 모두 실패하면 자리가 돌아와 바로 다시 받는다", async () => {
    vi.mocked(email.sendMail).mockRejectedValue(new Error("down"));
    expect(await burst("a", 70)).toBe(60);
    expect(await total()).toBe(60);
    await flush();
    expect(await db.rateLimitHit.count({ where: requests })).toBe(0);
    expect(await db.rateLimitHit.count({ where: failures })).toBe(180);
    vi.mocked(email.sendMail).mockResolvedValue(undefined);
    expect(await burst("b", 5)).toBe(5);
    await flush();
    expect(await total()).toBe(5);
  }, 60_000);

  it("로그인에 실패하면 이미 받은 요청까지 멈추고, 5분이 지나면 다시 보낸다", async () => {
    const send = vi.mocked(email.sendMail).mockReset().mockRejectedValue(new email.MailAccountError("535"));
    expect(await burst("d", 30)).toBe(30);
    for (const fn of state.after.splice(0)) await fn(); // 하나씩 보내면 첫 실패 뒤로는 보내지 않는다
    expect(send).toHaveBeenCalledTimes(1);
    expect(await total()).toBe(0);
    expect(await burst("e", 5)).toBe(0);
    await db.rateLimitHit.updateMany({ where: { key: "mail:pause" }, data: { createdAt: new Date(Date.now() - 5 * 60_000) } });
    send.mockResolvedValue(undefined);
    expect(await burst("f", 5)).toBe(5);
    await flush();
    expect(send).toHaveBeenCalledTimes(6);
    expect(await total()).toBe(5);
  }, 60_000);

  it("받는 쪽 실패는 전체 발송량을 성공처럼 채우고 전체 실패 상한은 채우지 않으며, 보내는 쪽 실패는 상한에서 막는다", async () => {
    const failTotal = () => db.rateLimitHit.count({ where: { key: "mail:fail-total" } });
    vi.mocked(email.sendMail).mockReset().mockRejectedValue(new email.MailRecipientError("550"));
    for (const [tag, accepted] of [["g", 50], ["h", 10], ["i", 0]] as const) {
      expect(await burst(tag, 50)).toBe(accepted); // 전체 발송량은 한 시간에 60통까지
      await flush();
    }
    expect([await total(), await failTotal()]).toEqual([60, 0]);
    expect(await db.rateLimitHit.count({ where: requests })).toBe(120); // IP의 요청 횟수도 그대로 둔다
    expect(await db.rateLimitHit.count({ where: failures })).toBe(120); // IP와 주소의 실패에는 그대로 센다
    vi.mocked(email.sendMail).mockRejectedValue(new Error("down"));
    await clean();
    for (const tag of ["j", "k"]) {
      expect(await burst(tag, 50)).toBe(50);
      await flush();
    }
    expect([await total(), await failTotal()]).toEqual([0, 100]);
    expect(await burst("l", 5)).toBe(0);
  }, 60_000);

  it("한 IP에서 받는 쪽 실패를 되풀이하면 전체 발송량보다 IP의 요청 제한에 먼저 걸린다", async () => {
    vi.mocked(email.sendMail).mockReset().mockRejectedValue(new email.MailRecipientError("550"));
    state.ip = "203.0.113.1";
    for (let i = 0; i < 10; i++) {
      await issueCode(`m${i}@vdt.test`, "SIGNUP");
      await flush();
    }
    await expect(issueCode("m10@vdt.test", "SIGNUP")).rejects.toThrow("요청이 너무 많습니다.");
    expect(await total()).toBe(10);
  }, 60_000);

  it("만료되고 하루가 지난 인증 기록만 지운다", async () => {
    const now = Date.now();
    const at = (tag: string, min: number) => ({ email: `${tag}@vdt.test`, purpose: "SIGNUP" as const, codeHash: "x", expiresAt: new Date(now + min * 60_000) });
    await db.emailVerification.createMany({ data: [at("old", -24 * 60 - 1), at("recent", -24 * 60 + 1), at("live", 5)] });
    expect(await deleteExpiredVerifications(new Date(now))).toBeGreaterThanOrEqual(1);
    const left = await db.emailVerification.findMany({ where: { email: { endsWith: "@vdt.test" } }, select: { email: true } });
    expect(left.map((v) => v.email).sort()).toEqual(["live@vdt.test", "recent@vdt.test"]);
  });

  it("결과를 알 수 없으면 자리를 돌려주지 않는다", async () => {
    vi.mocked(email.sendMail).mockRejectedValue(new email.MailUncertainError("?"));
    expect(await burst("c", 3)).toBe(3);
    await flush();
    expect(await total()).toBe(3);
  });
});
