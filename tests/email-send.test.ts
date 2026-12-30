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

function handle(socket: Socket) {
  const fault = faults[connections++];
  sockets.push(socket);
  socket.on("error", () => {});
  const reply = (stage: Stage, ok: string) => {
    if (fault?.stage !== stage) return void socket.write(`${ok}\r\n`);
    if (fault.act === "drop") return void socket.destroy();
    if (fault.act !== "hang") socket.write(`${fault.act}\r\n`);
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
      } else if (line.startsWith("EHLO")) reply("EHLO", "250-local\r\n250 AUTH PLAIN");
      else if (line.startsWith("AUTH")) reply("AUTH", "235 OK");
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
let MailUncertainError: typeof import("@/lib/email").MailUncertainError;

beforeEach(async () => {
  faults = [];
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
  ({ sendMail, MailUncertainError } = await import("@/lib/email"));
});

afterEach(async () => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  sockets.forEach((s) => s.destroy());
  await new Promise((r) => server.close(r));
});

const failure = () => sendMail(mail).then(() => null, (e: unknown) => e);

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
    ["AUTH", "535 bad credentials"],
    ["RCPT", "550 no such user"],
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
