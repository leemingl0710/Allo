import { createServer, type Server, type Socket } from "node:net";
import type { AddressInfo } from "node:net";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * 실제 nodemailer를 이 컴퓨터의 가짜 SMTP 서버에 붙여 단계별로 끊는다 (Gmail에는 연결하지 않는다).
 * 접속 정보와 제한 시간만 바꾸고, 풀 설정 등 나머지 옵션은 email.ts가 준 그대로 쓴다.
 */
const smtp = vi.hoisted(() => ({ port: 0, options: [] as Record<string, unknown>[] }));
vi.mock("server-only", () => ({}));
vi.mock("nodemailer", async (original) => {
  const real = (await original<{ default: typeof import("nodemailer") }>()).default;
  return {
    default: {
      ...real,
      createTransport: (options: Record<string, unknown>) => {
        smtp.options.push(options);
        return real.createTransport({
          ...options,
          host: "127.0.0.1",
          port: smtp.port,
          secure: false,
          ignoreTLS: true,
          connectionTimeout: 300,
          greetingTimeout: 300,
          socketTimeout: 300,
        } as Parameters<typeof real.createTransport>[0]);
      },
    },
  };
});

type Stage = "greeting" | "EHLO" | "AUTH" | "MAIL" | "RCPT" | "DATA" | "body";
/** 그 단계에서 할 일: 끊기, 답하지 않기, 또는 보낼 응답 */
type Fault = { stage: Stage; act: "drop" | "hang" | (string & {}) };

let server: Server;
let sockets: Socket[];
/** 연결 순서대로 적용할 고장 (없으면 정상) */
let faults: (Fault | undefined)[];
let connections: number;
/** 서버가 끝까지 받은 본문 수 */
let bodies: number;
/** 첫 연결이 메일 한 통을 받고 쉬다가 다음 MAIL FROM의 응답으로 읽힐 종료 안내 */
let idleNotice: string | undefined;
/** Gmail처럼 MAIL·RCPT·DATA를 한꺼번에 받는 서버인지 */
let pipelining: boolean;

function handle(socket: Socket) {
  const fault = faults[connections++];
  sockets.push(socket);
  socket.on("error", () => {});
  let hung = false; // 응답은 순서대로 가므로, 멈춘 뒤에는 뒤따라온 명령에도 답하지 않는다
  const reply = (stage: Stage, ok: string) => {
    if (hung) return;
    if (fault?.stage !== stage) return void socket.write(`${ok}\r\n`);
    if (fault.act === "drop") return void socket.destroy();
    if (fault.act === "hang") hung = true;
    else socket.write(`${fault.act}\r\n`);
  };
  let buffer = "";
  let inBody = false;
  socket.on("data", (chunk) => {
    buffer += chunk.toString();
    for (;;) {
      const end = inBody ? "\r\n.\r\n" : "\r\n";
      const at = buffer.indexOf(end);
      if (at < 0) return;
      const line = buffer.slice(0, at).toUpperCase();
      buffer = buffer.slice(at + end.length);
      if (inBody) {
        inBody = false;
        bodies++;
        reply("body", "250 OK");
      } else if (line.startsWith("EHLO")) reply("EHLO", `250-local\r\n${pipelining ? "250-PIPELINING\r\n" : ""}250 AUTH PLAIN`);
      else if (line.startsWith("AUTH")) reply("AUTH", "235 OK");
      else if (line.startsWith("MAIL") && idleNotice && bodies > 0 && socket === sockets[0]) socket.end(`${idleNotice}\r\n`);
      else if (line.startsWith("MAIL")) reply("MAIL", "250 OK");
      else if (line.startsWith("RCPT")) reply("RCPT", "250 OK");
      else if (line === "DATA") {
        inBody = fault?.stage !== "DATA";
        reply("DATA", "354 go");
      } else socket.write("250 OK\r\n");
    }
  });
  reply("greeting", "220 local ESMTP");
}

const mail = { to: "to@example.test", subject: "제목", html: "<p>본문</p>", text: "본문" };
let sendMail: typeof import("@/lib/email").sendMail;
let MailAccountError: typeof import("@/lib/email").MailAccountError;
let MailRecipientError: typeof import("@/lib/email").MailRecipientError;
let MailUncertainError: typeof import("@/lib/email").MailUncertainError;

beforeEach(async () => {
  faults = [];
  idleNotice = undefined;
  pipelining = false;
  sockets = [];
  connections = bodies = 0;
  smtp.options = [];
  server = createServer(handle);
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  smtp.port = (server.address() as AddressInfo).port;
  vi.stubEnv("GMAIL_USER", "from@example.test");
  vi.stubEnv("GMAIL_APP_PASSWORD", "fake");
  vi.spyOn(console, "warn").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
  // 공유 풀이 테스트 사이에 남지 않게 모듈을 새로 읽는다
  vi.resetModules();
  ({ sendMail, MailAccountError, MailRecipientError, MailUncertainError } = await import("@/lib/email"));
});

afterEach(async () => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  sockets.forEach((s) => s.destroy());
  await new Promise((r) => server.close(r));
});

const failure = () => sendMail(mail).then(() => null, (e: unknown) => e);

describe("Resend 발송 오류", () => {
  beforeEach(() => {
    vi.stubEnv("GMAIL_USER", "");
    vi.stubEnv("RESEND_API_KEY", "re_fake");
  });
  afterEach(() => vi.unstubAllGlobals());
  const reject = (status: number, name = "x", message = "x") => async () => Response.json({ name, message, statusCode: status }, { status });

  it.each([
    [401, "validation_error", "API key is invalid", true],
    [400, "validation_error", "API key is invalid", true],
    [401, "missing_api_key", "Missing API Key", true],
    [401, "restricted_api_key", "This API key is restricted to only send emails.", true],
    [403, "restricted_api_key", "API key is not active", true],
    [403, "suspended_api_key", "This API key is suspended", true],
    [403, "invalid_permission", "Access token is missing required scopes.", true],
    [403, "invalid_api_key", "API key is invalid", true],
    [429, "daily_quota_exceeded", "You have exceeded your daily email sending quota.", true],
    [429, "rate_limit_exceeded", "Too many requests.", false],
    [400, "validation_error", "An error was found with one or more fields in the request.", false],
    [403, "validation_error", "The `example.test` domain is not verified. Please, add and verify your domain.", false],
  ] as const)("%i %s(%s)의 계정 문제 여부는 %s", async (status, name, message, account) => {
    vi.stubGlobal("fetch", vi.fn(reject(status, name, message)));
    expect((await failure()) instanceof MailAccountError).toBe(account);
  });

  it.each([
    ["Invalid `to` field. The email address needs to follow the `email@example.com` format.", true],
    ["Invalid `from` field. The email address needs to follow the `email@example.com` format.", false],
  ])("422 %s의 받는 쪽 문제 여부는 %s", async (message, recipient) => {
    vi.stubGlobal("fetch", vi.fn(reject(422, "validation_error", message)));
    expect((await failure()) instanceof MailRecipientError).toBe(recipient);
  });

  it.each([
    ["응답을 받지 못하면 알 수 없음", async () => { throw new TypeError("fetch failed"); }, true],
    ["5xx면 알 수 없음", reject(500), true],
    ["4xx면 확실한 실패", reject(422), false],
  ] as const)("%s으로 알린다", async (_, fetch, uncertain) => {
    vi.stubGlobal("fetch", vi.fn(fetch)); // 실제로 보내지 않는다
    const e = await failure();
    expect(e).toBeInstanceOf(Error);
    expect(e instanceof MailUncertainError).toBe(uncertain);
  });
});

describe("Gmail 발송: 오류가 난 단계별 다시 보내기", () => {
  it("정상이면 한 번만 보내고, 공유 풀 설정을 지킨다", async () => {
    await sendMail(mail);
    await sendMail(mail);
    expect({ connections, bodies }).toEqual({ connections: 1, bodies: 2 });
    expect(smtp.options).toHaveLength(1);
    expect(smtp.options[0]).toMatchObject({ pool: true, maxConnections: 3, maxRequeues: 1 });
  });

  it.each(["greeting", "EHLO", "AUTH", "MAIL", "RCPT", "DATA"] as const)(
    "본문 전(%s)에 응답이 없으면 새 연결로 한 번 다시 보낸다",
    async (stage) => {
      faults = [{ stage, act: "hang" }];
      await sendMail(mail);
      expect({ connections, bodies }).toEqual({ connections: 2, bodies: 1 });
      expect(smtp.options).toHaveLength(2);
    },
  );

  it.each(["EHLO", "AUTH", "MAIL", "RCPT", "DATA"] as const)("본문 전(%s)에 끊겨도 한 번 다시 보낸다", async (stage) => {
    faults = [{ stage, act: "drop" }];
    await sendMail(mail);
    expect({ connections, bodies }).toEqual({ connections: 2, bodies: 1 });
  });

  it("인사 전에 거듭 끊겨 풀이 포기해도(code 없는 오류) 새 연결로 한 번 다시 보낸다", async () => {
    faults = [{ stage: "greeting", act: "drop" }, { stage: "greeting", act: "drop" }];
    await sendMail(mail);
    // 풀이 스스로 한 번 더 시도한 2번 + 새 연결 1번
    expect({ connections, bodies }).toEqual({ connections: 3, bodies: 1 });
    expect(smtp.options).toHaveLength(2);
  });

  it("쉬는 동안 끊긴 풀 연결이 있어도 다음 메일은 한 통만 간다", async () => {
    await sendMail(mail);
    sockets[0].destroy();
    await sendMail(mail);
    expect(bodies).toBe(2);
  });

  it.each([
    ["greeting", "421 4.3.0 try again"],
    ["MAIL", "421 4.7.0 closing connection"],
    ["MAIL", "451 4.4.2 Timeout - closing connection"],
    ["RCPT", "421 4.4.2 Timeout"],
    ["DATA", "451 4.4.2 Timeout"],
  ] as const)("본문 전(%s)에 연결 종료 안내(%s)를 받으면 새 연결로 한 번 다시 보낸다", async (stage, act) => {
    faults = [{ stage, act }];
    await sendMail(mail);
    expect({ connections, bodies }).toEqual({ connections: 2, bodies: 1 });
  });

  it("쉬던 풀 연결이 종료 안내를 보내도 다음 메일은 한 통만 간다", async () => {
    idleNotice = "421 4.4.2 Timeout - closing connection";
    await sendMail(mail);
    await sendMail(mail);
    expect({ connections, bodies }).toEqual({ connections: 2, bodies: 2 });
  });

  it("종료 안내 뒤 다시 보내기도 본문 전에 실패하면 확실한 실패로, 본문 뒤에 끊기면 알 수 없음으로 알린다", async () => {
    faults = [{ stage: "MAIL", act: "421 bye" }, { stage: "MAIL", act: "hang" }];
    const e = await failure();
    expect(e).toBeInstanceOf(Error);
    expect(e).not.toBeInstanceOf(MailUncertainError);
    expect({ connections, bodies }).toEqual({ connections: 2, bodies: 0 });
    faults = [undefined, undefined, { stage: "MAIL", act: "421 bye" }, { stage: "body", act: "drop" }];
    expect(await failure()).toBeInstanceOf(MailUncertainError);
    expect({ connections, bodies }).toEqual({ connections: 4, bodies: 1 });
  });

  it("다시 보낼 때도 종료 안내를 받으면 더 보내지 않는다", async () => {
    faults = [{ stage: "MAIL", act: "421 bye" }, { stage: "MAIL", act: "421 bye" }];
    expect(await failure()).toBeInstanceOf(Error);
    expect({ connections, bodies }).toEqual({ connections: 2, bodies: 0 });
  });

  it("다시 보내기도 본문 전에 실패하면 거기서 멈추고 확실한 실패로 알린다", async () => {
    faults = [{ stage: "MAIL", act: "hang" }, { stage: "MAIL", act: "hang" }];
    const e = await failure();
    expect(e).toBeInstanceOf(Error);
    expect(e).not.toBeInstanceOf(MailUncertainError);
    expect({ connections, bodies }).toEqual({ connections: 2, bodies: 0 });
  });

  it.each(["hang", "drop"] as const)("본문을 보낸 뒤 응답을 못 받으면(%s) 다시 보내지 않고 알 수 없음으로 알린다", async (act) => {
    faults = [{ stage: "body", act }];
    expect(await failure()).toBeInstanceOf(MailUncertainError);
    // 풀이 스스로 다시 줄 세우지도 않는지 잠시 기다려 확인한다
    await new Promise((r) => setTimeout(r, 300));
    expect({ connections, bodies }).toEqual({ connections: 1, bodies: 1 });
  });

  it("다시 보낸 메일이 본문 뒤에 끊기면 알 수 없음으로 알린다", async () => {
    faults = [{ stage: "EHLO", act: "hang" }, { stage: "body", act: "hang" }];
    expect(await failure()).toBeInstanceOf(MailUncertainError);
    expect({ connections, bodies }).toEqual({ connections: 2, bodies: 1 });
  });

  it.each([
    ["AUTH", "535 5.7.8 bad credentials", true],
    ["AUTH", "454 4.7.0 Too many login attempts", true],
    ["AUTH", "421 4.7.0 Try again later, closing connection", true],
    ["AUTH", "421 4.3.0 Temporary System Problem", false],
    ["MAIL", "421 4.7.0 closing connection", false],
    ["AUTH", "454 4.7.0 Cannot authenticate due to temporary system problem", false],
    ["MAIL", "550 5.4.5 Daily user sending limit exceeded", true],
    ["DATA", "550 5.4.5 Daily user sending limit exceeded", true],
    ["body", "421 4.7.28 unusual rate", true],
    ["RCPT", "550 5.1.1 no such user", false],
    ["RCPT", "452 4.2.2 over quota", false],
    ["RCPT", "450 4.2.1 receiving too quickly", false],
    ["AUTH", "hang", false],
  ] as const)("%s에서 %s로 실패하면 계정 문제인지 가린다 (%s)", async (stage, act, account) => {
    faults = Array.from({ length: 4 }, () => ({ stage, act }));
    const e = await failure();
    expect(e).toBeInstanceOf(Error);
    expect(e).not.toBeInstanceOf(MailUncertainError);
    expect(e instanceof MailAccountError).toBe(account);
  });

  it.each([
    ["AUTH", "535 bad credentials"],
    ["RCPT", "550 no such user"],
    ["MAIL", "451 4.3.0 try later"],
    ["DATA", "554 refused"],
    ["body", "552 rejected"],
    ["body", "421 4.4.2 Timeout"],
    ["body", "451 4.4.2 Timeout"],
  ] as const)("서버가 거절하면(%s) 다시 보내지 않고 확실한 실패로 알린다", async (stage, act) => {
    faults = [{ stage, act }];
    const e = await failure();
    expect(e).toBeInstanceOf(Error);
    expect(e).not.toBeInstanceOf(MailUncertainError);
    expect(connections).toBe(1);
  });

  it.each([
    ["RCPT", "550 5.1.1 no such user", false, true],
    ["RCPT", "550 5.1.1 no such user", true, true],
    ["RCPT", "452 4.2.2 over quota", true, true],
    ["body", "550 5.1.1 no such user", false, true],
    ["RCPT", "550 5.7.1 relaying denied", true, false],
    ["MAIL", "550 5.1.0 sender rejected", true, false],
    ["DATA", "554 5.3.0 refused", true, false],
  ] as const)("%s에서 %s로 실패하면(PIPELINING %s) 받는 쪽 문제인지 가린다 (%s)", async (stage, act, pipelined, recipient) => {
    pipelining = pipelined;
    faults = [{ stage, act }];
    const e = await failure();
    expect(e).toBeInstanceOf(Error);
    expect(e).not.toBeInstanceOf(MailUncertainError);
    expect(e instanceof MailRecipientError).toBe(recipient);
  });

  it("보낼 수 없는 모양의 주소는 연결하기 전에 받는 쪽 문제로 알린다", async () => {
    const e = await sendMail({ ...mail, to: "a b@@example.test" }).then(() => null, (err: unknown) => err);
    expect(e).toBeInstanceOf(MailRecipientError);
    expect(bodies).toBe(0);
  });
});

describe("Gmail 발송: 명령을 한꺼번에 받는 서버(PIPELINING)", () => {
  beforeEach(() => {
    pipelining = true;
  });

  it("정상이면 같은 연결로 한 번씩만 보낸다", async () => {
    await sendMail(mail);
    await sendMail(mail);
    expect({ connections, bodies }).toEqual({ connections: 1, bodies: 2 });
  });

  it.each([
    ["MAIL", "hang"],
    ["MAIL", "drop"],
    ["RCPT", "drop"],
    ["DATA", "drop"],
    ["DATA", "hang"],
    ["MAIL", "421 4.7.0 closing connection"],
    ["DATA", "451 4.4.2 Timeout"],
  ] as const)("본문 전(%s)에 %s이면 새 연결로 한 번 다시 보낸다", async (stage, act) => {
    faults = [{ stage, act }];
    await sendMail(mail);
    expect(connections).toBe(2);
    expect(bodies).toBe(1);
  });

  it("쉬던 풀 연결이 종료 안내를 보내도 다음 메일은 한 통만 간다", async () => {
    idleNotice = "421 4.4.2 Timeout - closing connection";
    await sendMail(mail);
    await sendMail(mail);
    expect({ connections, bodies }).toEqual({ connections: 2, bodies: 2 });
  });

  it.each(["hang", "drop"] as const)("본문을 보낸 뒤 응답을 못 받으면(%s) 다시 보내지 않고 알 수 없음으로 알린다", async (act) => {
    faults = [{ stage: "body", act }];
    expect(await failure()).toBeInstanceOf(MailUncertainError);
    expect({ connections, bodies }).toEqual({ connections: 1, bodies: 1 });
  });

  it.each([
    ["RCPT", "550 no such user"],
    ["MAIL", "451 4.3.0 try later"],
    ["DATA", "554 refused"],
    ["body", "552 rejected"],
  ] as const)("서버가 거절하면(%s) 다시 보내지 않고 확실한 실패로 알린다", async (stage, act) => {
    faults = [{ stage, act }];
    const e = await failure();
    expect(e).toBeInstanceOf(Error);
    expect(e).not.toBeInstanceOf(MailUncertainError);
    expect(connections).toBe(1);
  });
});
