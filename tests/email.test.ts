import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
const { definitelyNotAccepted, isClosingNotice, isConnectionError, mailConfigured } = await import("@/lib/email");

describe("isConnectionError", () => {
  it("연결이 끊기거나 응답이 없는 오류만 다시 보낼 대상으로 본다", () => {
    for (const code of ["ECONNECTION", "ESOCKET", "ETIMEDOUT", "ECONNRESET", "EPIPE"])
      expect(isConnectionError(Object.assign(new Error("x"), { code }))).toBe(true);
  });

  it("풀이 code 없이 알리는 연결 종료도 다시 보낼 대상으로 본다", () => {
    expect(isConnectionError(new Error("Reached maximum number of retries after connection was closed"))).toBe(true);
    expect(isConnectionError(new Error("Unexpected socket close"))).toBe(true);
    // 같은 문구라도 다른 code가 있으면 code를 따른다
    expect(isConnectionError(Object.assign(new Error("Unexpected socket close"), { code: "EAUTH" }))).toBe(false);
  });

  it("인증 실패·수신 거부 같은 오류와 코드가 없는 값은 제외한다", () => {
    expect(isConnectionError(Object.assign(new Error("x"), { code: "EAUTH" }))).toBe(false);
    expect(isConnectionError(Object.assign(new Error("x"), { code: "EENVELOPE" }))).toBe(false);
    expect(isConnectionError(new Error("x"))).toBe(false);
    expect(isConnectionError(null)).toBe(false);
    expect(isConnectionError("ECONNRESET")).toBe(false);
  });
});

describe("isClosingNotice", () => {
  const err = (props: object) => Object.assign(new Error("x"), props);

  it("421, 451 4.4.2, EPROTOCOL은 연결을 닫는다는 안내로 본다", () => {
    expect(isClosingNotice(err({ code: "EENVELOPE", responseCode: 421, response: "421 4.7.0 closing" }))).toBe(true);
    expect(isClosingNotice(err({ code: "EENVELOPE", responseCode: 451, response: "451 4.4.2 Timeout - closing connection" }))).toBe(true);
    expect(isClosingNotice(err({ code: "EENVELOPE", responseCode: 451, response: "451-4.4.2 Timeout\n451 4.4.2 bye" }))).toBe(true);
    expect(isClosingNotice(err({ code: "EPROTOCOL" }))).toBe(true);
  });

  it("다른 거절과 응답이 없는 오류는 제외한다", () => {
    expect(isClosingNotice(err({ code: "EENVELOPE", responseCode: 451, response: "451 4.3.0 try later" }))).toBe(false);
    expect(isClosingNotice(err({ code: "EENVELOPE", responseCode: 550, response: "550 no such user" }))).toBe(false);
    expect(isClosingNotice(err({ code: "EAUTH", responseCode: 535 }))).toBe(false);
    expect(isClosingNotice(null)).toBe(false);
  });
});

describe("definitelyNotAccepted", () => {
  const err = (props: object) => Object.assign(new Error("x"), props);
  // nodemailer는 어느 단계에서 끊겨도 command를 "CONN"으로 남긴다
  const timeout = err({ code: "ETIMEDOUT", command: "CONN" });

  it("같은 시간 초과라도 본문을 보내기 전이면 확실히 안 갔고, 보낸 뒤면 알 수 없다", () => {
    expect(definitelyNotAccepted(timeout, false)).toBe(true);
    expect(definitelyNotAccepted(timeout, true)).toBe(false);
  });

  it("본문 뒤라도 서버가 거절했으면 확실히 안 갔다", () => {
    expect(definitelyNotAccepted(err({ code: "EMESSAGE", command: "DATA", responseCode: 552 }), true)).toBe(true);
    expect(definitelyNotAccepted(err({ code: "EENVELOPE", command: "API" }), true)).toBe(true);
  });

  it("본문 뒤의 그 밖의 오류는 알 수 없다", () => {
    expect(definitelyNotAccepted(err({ code: "ECONNECTION", responseCode: 250 }), true)).toBe(false);
    expect(definitelyNotAccepted(null, true)).toBe(false);
  });
});

describe("mailConfigured", () => {
  afterEach(() => vi.unstubAllEnvs());
  const env = (v: Record<string, string>) => {
    for (const k of ["GMAIL_USER", "GMAIL_APP_PASSWORD", "RESEND_API_KEY", "ALLOW_DEV_OUTBOX"]) vi.stubEnv(k, "");
    for (const [k, val] of Object.entries(v)) vi.stubEnv(k, val);
  };

  it("운영에서 아무 설정이 없으면 보낼 수 없다", () => {
    env({ NODE_ENV: "production" });
    expect(mailConfigured()).toBe(false);
  });

  it("Gmail은 아이디와 앱 비밀번호가 둘 다 있어야 한다", () => {
    env({ NODE_ENV: "production", GMAIL_USER: "a@gmail.com", GMAIL_APP_PASSWORD: "   " });
    expect(mailConfigured()).toBe(false);
    env({ NODE_ENV: "production", GMAIL_USER: "a@gmail.com", GMAIL_APP_PASSWORD: "abcd efgh" });
    expect(mailConfigured()).toBe(true);
  });

  it("Resend 키나 개발 메일함 허용이 있으면 보낼 수 있다", () => {
    env({ NODE_ENV: "production", RESEND_API_KEY: "re_x" });
    expect(mailConfigured()).toBe(true);
    env({ NODE_ENV: "production", ALLOW_DEV_OUTBOX: "true" });
    expect(mailConfigured()).toBe(true);
  });

  it("개발 환경에서는 개발 메일함으로 보낸다", () => {
    env({ NODE_ENV: "development" });
    expect(mailConfigured()).toBe(true);
  });
});
