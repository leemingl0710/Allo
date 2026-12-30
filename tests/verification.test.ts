import { beforeEach, describe, expect, it, vi } from "vitest";

type Row = { id: string; codeHash: string; createdAt: Date; expiresAt: Date; attempts: number; sentAt: Date | null; sendFailedAt: Date | null };
const state = vi.hoisted(() => ({ row: null as Row | null, after: null as (() => Promise<void>) | null, hits: [] as { createdAt: Date }[] }));

vi.mock("server-only", () => ({}));
vi.mock("next/headers", () => ({ headers: async () => new Headers({ "x-forwarded-for": "203.0.113.7" }) }));
vi.mock("next/server", () => ({ after: (fn: () => Promise<void>) => void (state.after = fn) }));
// 인증 기록 한 줄만 흉내 낸다
vi.mock("@/lib/db", () => {
  const emailVerification = {
    findFirst: async () => state.row && { ...state.row },
    deleteMany: async () => void (state.row = null),
    create: async ({ data }: { data: Partial<Row> }) =>
      (state.row = { id: "v1", createdAt: new Date(), attempts: 0, sentAt: null, sendFailedAt: null, ...data } as Row),
    updateMany: async ({ data }: { data: Partial<Row> }) => {
      const { attempts, ...rest } = data as { attempts?: unknown } & Partial<Row>;
      void attempts;
      Object.assign(state.row!, rest);
      return { count: 1 };
    },
  };
  // 요청 제한 기록: 정해 둔 값(state.hits)만 돌려준다 (세는 규칙은 rate-limit.test.ts에서 확인)
  const rateLimitHit = { findMany: async () => state.hits, createMany: async () => {}, deleteMany: async () => {} };
  const tx = { emailVerification, rateLimitHit, $executeRaw: async () => 0 };
  return { db: { ...tx, $transaction: (fn: (t: typeof tx) => unknown) => fn(tx) } };
});
vi.mock("@/lib/email", () => ({
  MailUncertainError: class extends Error {},
  mailConfigured: () => true,
  sendsRealMail: () => true,
  sendMail: vi.fn(),
  verificationMail: (to: string, code: string) => ({ to, subject: "", html: "", text: code }),
}));

const { MailUncertainError, sendMail } = await import("@/lib/email");
const { checkCode, issueCode, sendStatus } = await import("@/lib/verification");
const { SEND_FAILED_MESSAGE, waitForSend } = await import("@/lib/wait-send");

const EMAIL = "a@example.test";
/** 번호를 발급하고 발송까지 끝낸 뒤 메일에 적힌 번호를 돌려준다 */
async function issue(error?: Error) {
  vi.mocked(sendMail).mockImplementation(async () => {
    if (error) throw error;
  });
  await issueCode(EMAIL, "SIGNUP");
  expect(await sendStatus("v1", "SIGNUP")).toBe("pending");
  await state.after!();
  return vi.mocked(sendMail).mock.lastCall![0].text;
}
const wrong = (code: string) => (code === "000000" ? "111111" : "000000");

beforeEach(() => {
  state.row = null;
  state.after = null;
  state.hits = [];
  vi.spyOn(console, "error").mockImplementation(() => {});
});

describe("인증 메일 발송 결과", () => {
  it("보냈으면 sent", async () => {
    await issue();
    expect(await sendStatus("v1", "SIGNUP")).toBe("sent");
  });

  it("확실히 실패했으면 failed: 틀린 번호에 다시 요청하라고 알리고, 10초 뒤 다시 요청할 수 있다", async () => {
    const code = await issue(new Error("x"));
    expect(await sendStatus("v1", "SIGNUP")).toBe("failed");
    await expect(checkCode(EMAIL, "SIGNUP", wrong(code))).rejects.toThrow(SEND_FAILED_MESSAGE);
    await expect(checkCode(EMAIL, "SIGNUP", code)).resolves.toBe("v1");
    await expect(issueCode(EMAIL, "SIGNUP")).rejects.toThrow(/^(10|9)초 후/);
  });

  it("메일이 갔을 수 있으면 unknown: 못 보냈다고 하지 않고, 원래 쿨다운(60초)을 지킨다", async () => {
    const code = await issue(new MailUncertainError("x"));
    expect(await sendStatus("v1", "SIGNUP")).toBe("unknown");
    await expect(checkCode(EMAIL, "SIGNUP", wrong(code))).rejects.toThrow("인증번호가 올바르지 않습니다.");
    await expect(checkCode(EMAIL, "SIGNUP", code)).resolves.toBe("v1");
    await expect(issueCode(EMAIL, "SIGNUP")).rejects.toThrow(/^(60|59)초 후/);
  });

  it("요청 제한에 걸리면 새로 보내지 않고, 이미 받은 번호는 계속 쓸 수 있다", async () => {
    const code = await issue();
    state.row!.createdAt = new Date(Date.now() - 61_000); // 쿨다운은 지난 상태
    state.hits = Array.from({ length: 10 }, () => ({ createdAt: new Date() }));
    vi.mocked(sendMail).mockClear();
    await expect(issueCode(EMAIL, "SIGNUP")).rejects.toThrow("요청이 너무 많습니다. 10분 후에 다시 시도해 주세요.");
    expect(sendMail).not.toHaveBeenCalled();
    await expect(checkCode(EMAIL, "SIGNUP", code)).resolves.toBe("v1");
  });

  it("화면은 unknown을 받으면 더 기다리지 않는다", async () => {
    const check = vi.fn(async () => ({ ok: true as const, data: "unknown" as const }));
    expect(await waitForSend(check, () => false)).toBe("unknown");
    expect(check).toHaveBeenCalledTimes(1);
  });
});
