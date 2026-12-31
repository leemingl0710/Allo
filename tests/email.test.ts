import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
const { definitelyNotAccepted, isClosingNotice, isConnectionError, isRecipientError, mailConfigured } = await import("@/lib/email");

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

describe("isRecipientError", () => {
  /** nodemailer가 서버의 거절을 알리는 모양 */
  const smtp = (command: string, response: string, code = "EENVELOPE") =>
    Object.assign(new Error(`Can't send mail: ${response}`), { code, command, response, responseCode: Number(response.slice(0, 3)) });

  it.each([
    "550-5.1.1 The email account that you tried to reach does not exist.\n550 5.1.1 Please try again",
    "550 5.1.0 Address rejected",
    "553 5.1.3 The recipient address is not a valid RFC 5321 address",
    "550 5.1.2 Bad destination system address",
    "556 5.1.10 Recipient address has null MX",
    "550 5.2.1 The email account that you tried to reach is disabled",
    "452 4.2.2 The recipient's inbox is out of storage space",
    "552 5.2.2 The recipient's inbox is out of storage space",
    "450 4.2.1 The user you are trying to contact is receiving mail too quickly",
    "555 5.5.2 Syntax error",
  ])("RCPT TO에서 받는 주소 때문에 거절됨: %s", (response) => {
    expect(isRecipientError(smtp("RCPT TO", response))).toBe(true);
  });

  it("본문 뒤에 알려 온 받는 주소 문제도 본다", () => {
    expect(isRecipientError(smtp("DATA", "550 5.1.1 no such user", "EMESSAGE"))).toBe(true);
    expect(isRecipientError(smtp("DATA", "552 5.2.2 over quota", "EMESSAGE"))).toBe(true);
  });

  it.each([
    ["MAIL FROM", "550 5.1.0 Sender rejected"],
    ["MAIL FROM", "553 5.1.1 bad address"],
    ["MAIL FROM", "555 5.5.2 Syntax error"],
    ["DATA", "550 5.1.0 rejected"],
    ["DATA", "554 5.5.2 Syntax error"],
    ["DATA", "552 5.2.3 Message exceeded size limits"],
    ["RCPT TO", "553 5.1.8 Sender address rejected: domain not found"],
    ["RCPT TO", "503 5.5.1 Bad sequence of commands"],
    ["RCPT TO", "550 5.7.1 Relaying denied"],
    ["RCPT TO", "550 5.4.5 Daily user sending limit exceeded"],
    ["RCPT TO", "450 4.7.28 unusual rate"],
    ["RCPT TO", "451 4.3.0 try later"],
    ["RCPT TO", "421 4.2.1 closing connection"],
    ["RCPT TO", "550 rejected"],
    ["AUTH PLAIN", "535 5.7.8 bad credentials"],
  ])("보내는 쪽 문제이거나 분명하지 않으면 아니다: %s %s", (command, response) => {
    expect(isRecipientError(smtp(command, response))).toBe(false);
  });

  it("보내기 전에 걸러진 주소는 받는 주소일 때만 본다", () => {
    const api = (message: string, props = {}) => Object.assign(new Error(message), { code: "EENVELOPE", command: "API", ...props });
    expect(isRecipientError(api('Invalid recipient "a<b@example.test"'))).toBe(true);
    expect(isRecipientError(api("Can't send mail - none of the recipients is a valid address", { rejectedErrors: [new Error("x")] }))).toBe(true);
    expect(isRecipientError(api('Invalid sender "x"'))).toBe(false);
    expect(isRecipientError(api("No recipients defined"))).toBe(false);
  });

  it("Resend는 to 필드가 잘못됐다는 답만 본다", () => {
    const resend = (statusCode: number, message: string, name = "validation_error") => ({ name, statusCode, message });
    expect(isRecipientError(resend(422, "Invalid `to` field. The email address needs to follow the `email@example.com` format."))).toBe(true);
    expect(isRecipientError(resend(422, "Invalid `from` field. The email address needs to follow the `email@example.com` format."))).toBe(false);
    expect(isRecipientError(resend(403, "The `example.test` domain is not verified. Please, add and verify your domain."))).toBe(false);
    expect(isRecipientError(resend(403, "You can only send testing emails to your own email address (`me@example.test`)."))).toBe(false);
    expect(isRecipientError(resend(401, "API key is invalid"))).toBe(false);
    expect(isRecipientError(resend(429, "Too many requests.", "rate_limit_exceeded"))).toBe(false);
  });

  it("연결 오류와 오류가 아닌 값은 아니다", () => {
    expect(isRecipientError(Object.assign(new Error("Timeout"), { code: "ETIMEDOUT", command: "CONN" }))).toBe(false);
    expect(isRecipientError(new Error("x"))).toBe(false);
    expect(isRecipientError(null)).toBe(false);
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
