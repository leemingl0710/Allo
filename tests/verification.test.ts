import { beforeEach, describe, expect, it, vi } from "vitest";

type Row = { id: string; codeHash: string; createdAt: Date; expiresAt: Date; attempts: number; sentAt: Date | null; sendFailedAt: Date | null };
const state = vi.hoisted(() => ({ row: null as Row | null, after: null as (() => Promise<void>) | null, hits: [] as { id?: string; key: string; createdAt: Date }[] }));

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
  // 요청 제한 기록: key와 id만 가린다 (창을 세는 규칙은 rate-limit.test.ts에서 확인)
  const rateLimitHit = {
    findMany: async ({ where }: { where: { key: string; createdAt: { gt: Date } } }) =>
      state.hits.filter((h) => h.key === where.key && h.createdAt > where.createdAt.gt).reverse(),
    createMany: async ({ data }: { data: typeof state.hits }) => void state.hits.push(...data),
    deleteMany: async ({ where }: { where: { id?: { in: string[] } } }) => {
      if (where.id) state.hits = state.hits.filter((h) => !where.id!.in.includes(h.id!));
    },
  };
  // DB 함수 take_rate_limit을 흉내 낸다 (진짜 함수는 rate-limit.db.test.ts에서 확인)
  const $queryRaw = async (_sql: TemplateStringsArray, rulesJson: string) => {
    const { waitFor } = await import("@/lib/rate-limit");
    const createdAt = new Date();
    const rules: { id: string; key: string; windows: Parameters<typeof waitFor>[1] }[] = JSON.parse(rulesJson);
    for (const [rule_index, { key, windows }] of rules.entries()) {
      const hits = state.hits.filter((h) => h.key === key).map((h) => h.createdAt).reverse();
      const wait_ms = waitFor(hits, windows, createdAt);
      if (wait_ms > 0) return [{ rule_index, wait_ms }];
    }
    state.hits.push(...rules.map(({ id, key }) => ({ id, key, createdAt })));
    return [];
  };
  const tx = { emailVerification, rateLimitHit, $queryRaw, $executeRaw: async () => 0 };
  return { db: { ...tx, $transaction: (fn: (t: typeof tx) => unknown) => fn(tx) } };
});
vi.mock("@/lib/email", async (original) => ({
  ...(await original<typeof import("@/lib/email")>()), // 오류 종류는 진짜를 쓴다
  mailConfigured: () => true,
  sendsRealMail: () => true,
  sendMail: vi.fn(),
  verificationMail: (to: string, code: string) => ({ to, subject: "", html: "", text: code }),
}));

const { MailAccountError, MailRecipientError, MailUncertainError, sendMail } = await import("@/lib/email");
const { checkCode, issueCode, sendStatus } = await import("@/lib/verification");
const { mailRules, MAIL_DOWN_MESSAGE, MAIL_FAILURE_LIMITS, MAIL_LIMITS } = await import("@/lib/rate-limit");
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
/** 재요청 대기가 지난 상태로 만든다 */
const passCooldown = () => {
  state.row!.createdAt = new Date(Date.now() - 61_000);
  if (state.row!.sendFailedAt) state.row!.sendFailedAt = new Date(Date.now() - 11_000);
};
const ipKey = mailRules({ ip: "203.0.113.7", realMail: true })[0].key;
const count = (prefix: string) => state.hits.filter((h) => h.key.startsWith(prefix)).length;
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
    state.hits = Array.from({ length: 10 }, () => ({ key: ipKey, createdAt: new Date() }));
    vi.mocked(sendMail).mockClear();
    await expect(issueCode(EMAIL, "SIGNUP")).rejects.toThrow("요청이 너무 많습니다. 10분 후에 다시 시도해 주세요.");
    expect(sendMail).not.toHaveBeenCalled();
    await expect(checkCode(EMAIL, "SIGNUP", code)).resolves.toBe("v1");
  });

  it("확실히 실패하면 요청 횟수를 돌려주고, 전체 한도가 찼던 자리로 바로 다시 요청할 수 있다", async () => {
    // 이번 요청이 전체 한도의 마지막 자리를 쓴다
    state.hits = Array.from({ length: MAIL_LIMITS.total[0].max - 1 }, () => ({ key: "mail:total", createdAt: new Date() }));
    await issue(new Error("x"));
    expect([count("mail:total"), count("ip:"), count("fail-")]).toEqual([MAIL_LIMITS.total[0].max - 1, 0, 2]);
    passCooldown();
    await issue(); // 메일 복구
    expect(await sendStatus("v1", "SIGNUP")).toBe("sent");
    expect([count("mail:total"), count("ip:")]).toEqual([MAIL_LIMITS.total[0].max, 1]);
  });

  it("같은 주소로 실패가 되풀이되면 실패 상한에서 막는다", async () => {
    for (let i = 0; i < 10; i++) {
      await issue(new Error("x"));
      passCooldown();
    }
    vi.mocked(sendMail).mockClear();
    await expect(issueCode(EMAIL, "SIGNUP")).rejects.toThrow("요청이 너무 많습니다. 10분 후에 다시 시도해 주세요.");
    expect(sendMail).not.toHaveBeenCalled();
    expect([count("mail:total"), count("ip:")]).toEqual([0, 0]);
  });

  it("받는 쪽 실패는 요청 횟수와 전체 발송량에 성공처럼 남기고 전체 실패로는 세지 않으며, 주소·IP의 실패 상한에는 그대로 센다", async () => {
    for (let i = 0; i < 10; i++) {
      await issue(new MailRecipientError("550"));
      expect(await sendStatus("v1", "SIGNUP")).toBe("failed");
      passCooldown();
    }
    expect([count("mail:total"), count("mail:fail-total"), count("ip:"), count("fail-ip"), count("fail-email")]).toEqual([10, 0, 10, 10, 10]);
    await expect(issueCode(EMAIL, "SIGNUP")).rejects.toThrow("요청이 너무 많습니다. 10분 후에 다시 시도해 주세요.");
  });

  it("보내는 쪽 실패는 서비스 전체 실패로 세고, 상한이 차면 막는다", async () => {
    const { max } = MAIL_FAILURE_LIMITS.total[0];
    state.hits = Array.from({ length: max - 1 }, () => ({ key: "mail:fail-total", createdAt: new Date() }));
    await issue(new Error("x"));
    expect(count("mail:fail-total")).toBe(max);
    passCooldown();
    await expect(issueCode(EMAIL, "SIGNUP")).rejects.toThrow(MAIL_DOWN_MESSAGE);
  });

  it("계정 문제가 되풀이되면 그때마다 발송을 멈춰 바로 실패로 알리고, 5분이 지나면 다시 보낸다", async () => {
    const passPause = () => {
      for (const h of state.hits) h.createdAt = new Date(h.createdAt.getTime() - 5 * 60_000);
      passCooldown();
    };
    for (let i = 0; i < 3; i++) {
      await issue(new MailAccountError("535"));
      expect(await sendStatus("v1", "SIGNUP")).toBe("failed");
      passCooldown();
      vi.mocked(sendMail).mockClear();
      await expect(issueCode(EMAIL, "SIGNUP")).rejects.toThrow(MAIL_DOWN_MESSAGE);
      expect(sendMail).not.toHaveBeenCalled();
      passPause();
    }
    await issue(); // 메일 복구
    expect(await sendStatus("v1", "SIGNUP")).toBe("sent");
    expect([count("mail:total"), count("mail:pause")]).toEqual([1, 3]);
  });

  it("Resend가 API 키를 거절해도 발송을 멈춘다", async () => {
    const real = await vi.importActual<typeof import("@/lib/email")>("@/lib/email");
    vi.stubEnv("GMAIL_USER", "");
    vi.stubEnv("RESEND_API_KEY", "re_fake");
    // 실제로 보내지 않는다
    const fetch = vi.fn(async () => Response.json({ name: "validation_error", message: "API key is invalid", statusCode: 401 }, { status: 401 }));
    vi.stubGlobal("fetch", fetch);
    try {
      vi.mocked(sendMail).mockImplementation(real.sendMail);
      await issueCode(EMAIL, "SIGNUP");
      await state.after!();
      expect(fetch).toHaveBeenCalledTimes(1);
      expect(count("mail:pause")).toBe(1);
      passCooldown();
      await expect(issueCode(EMAIL, "SIGNUP")).rejects.toThrow(MAIL_DOWN_MESSAGE);
    } finally {
      vi.unstubAllEnvs();
      vi.unstubAllGlobals();
    }
  });

  it("요청을 받은 뒤 발송이 멈추면 보내지 않고 실패로 알리며, 요청·실패·멈춤 어느 것으로도 세지 않는다", async () => {
    vi.mocked(sendMail).mockClear();
    await issueCode(EMAIL, "SIGNUP");
    state.hits.push({ key: "mail:pause", createdAt: new Date() }); // 먼저 보낸 다른 메일이 로그인에 실패했다
    await state.after!();
    expect(sendMail).not.toHaveBeenCalled();
    expect(await sendStatus("v1", "SIGNUP")).toBe("failed");
    expect(state.hits.map((h) => h.key)).toEqual(["mail:pause"]);
  });

  it("다른 확실한 실패나 알 수 없는 결과로는 멈추지 않는다", async () => {
    await issue(new Error("550"));
    passCooldown();
    await issue(new MailUncertainError("x"));
    expect(count("mail:pause")).toBe(0);
  });

  it("메일이 갔을 수 있으면 횟수를 돌려주지 않는다", async () => {
    await issue(new MailUncertainError("x"));
    expect([count("mail:total"), count("ip:"), count("fail-")]).toEqual([1, 1, 0]);
  });

  it("화면은 unknown을 받으면 더 기다리지 않는다", async () => {
    const check = vi.fn(async () => ({ ok: true as const, data: "unknown" as const }));
    expect(await waitForSend(check, () => false)).toBe("unknown");
    expect(check).toHaveBeenCalledTimes(1);
  });
});
