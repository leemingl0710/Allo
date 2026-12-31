import "server-only";
import { appendFile, mkdir } from "node:fs/promises";
import { join } from "node:path";
import type { VerificationPurpose } from "@prisma/client";
import nodemailer, { type Transporter } from "nodemailer";
import type SMTPPool from "nodemailer/lib/smtp-pool";
import { Resend } from "resend";
import { errorLabel } from "@/lib/error-label";

export type Mail = { to: string; subject: string; html: string; text: string };

const OUTBOX_DIR = join(process.cwd(), ".mail-outbox");

/**
 * 메일 발송. 아래 순서로 처음 설정된 방법을 쓴다.
 * 1. Gmail SMTP: GMAIL_USER + GMAIL_APP_PASSWORD (Google 앱 비밀번호)
 * 2. Resend: RESEND_API_KEY (+ EMAIL_FROM)
 * 3. 개발용 메일함: 실제로 보내지 않고 .mail-outbox/outbox.jsonl과 서버 콘솔에 남긴다.
 *    운영에서는 ALLOW_DEV_OUTBOX=true일 때만 허용한다.
 */
export async function sendMail(mail: Mail) {
  const t = mailTransport();
  if (t.kind === "gmail") return sendViaGmail(mail, t.user, t.pass);
  if (t.kind === "resend") return sendViaResend(mail, t.key);
  if (t.kind === "none")
    throw new Error("메일 발송 설정이 없습니다. GMAIL_USER/GMAIL_APP_PASSWORD 또는 RESEND_API_KEY를 설정하세요.");
  await mkdir(OUTBOX_DIR, { recursive: true });
  await appendFile(join(OUTBOX_DIR, "outbox.jsonl"), JSON.stringify({ ...mail, at: new Date().toISOString() }) + "\n");
  console.log(`\n[개발 메일함] → ${mail.to}\n제목: ${mail.subject}\n${mail.text}\n`);
}

type Transport =
  | { kind: "gmail"; user: string; pass: string }
  | { kind: "resend"; key: string }
  | { kind: "outbox" }
  | { kind: "none" };

function mailTransport(): Transport {
  const user = process.env.GMAIL_USER?.trim();
  // 앱 비밀번호는 "abcd efgh ijkl mnop"처럼 띄어 써서 보여 주므로 공백을 지운다
  const pass = process.env.GMAIL_APP_PASSWORD?.replace(/\s+/g, "");
  if (user && pass) return { kind: "gmail", user, pass };
  const key = process.env.RESEND_API_KEY?.trim();
  if (key) return { kind: "resend", key };
  if (process.env.NODE_ENV === "production" && process.env.ALLOW_DEV_OUTBOX !== "true") return { kind: "none" };
  return { kind: "outbox" };
}

/** 메일을 보낼 방법이 설정되어 있는지. 응답 뒤에 보내기 전에 미리 확인해서, 설정이 없으면 바로 오류를 알린다. */
export function mailConfigured() {
  return mailTransport().kind !== "none";
}

/** 실제로 메일이 나가는 방법인지 (개발용 메일함이 아닌지). 발송 한도를 지킬 필요가 있는지 판단한다. */
export function sendsRealMail() {
  return mailTransport().kind !== "outbox";
}

/**
 * nodemailer(8.0.11) 풀이 code 없이 알리는 연결 종료. 서버가 인사하기 전에 연결을 닫으면 이렇게 온다.
 * (smtp-pool/index.js의 _failDeliveryOnConnectionClose, pool-resource.js의 connect)
 */
const CODELESS_CLOSE = ["Reached maximum number of retries after connection was closed", "Unexpected socket close"];

/** 연결이 끊기거나 응답이 없어서 난 오류인지 (인증 실패·수신 거부 같은 오류는 다시 보내도 같으므로 제외) */
export function isConnectionError(e: unknown) {
  const code = (e as { code?: unknown } | null)?.code;
  if (code === undefined) return e instanceof Error && CODELESS_CLOSE.includes(e.message);
  return typeof code === "string" && ["ECONNECTION", "ESOCKET", "ETIMEDOUT", "ECONNRESET", "EPIPE"].includes(code);
}

/** 메일이 도착했는지 알 수 없는 발송 오류. 다시 보내면 두 통이 갈 수 있어 실패로 단정하지 않는다. */
export class MailUncertainError extends Error {}

/** 받는 사람과 상관없이 메일 계정 문제로 보내지 못한 확실한 실패. 고쳐지기 전에는 다음 메일도 실패한다. */
export class MailAccountError extends Error {}

/** 받는 주소 하나의 문제(없는 주소, 가득 찬 메일함 등)로 보내지 못한 확실한 실패. 다른 주소로 가는 메일은 보낼 수 있다. */
export class MailRecipientError extends Error {}

/**
 * 로그인 실패나 계정의 발송 한도 초과인지. 되풀이하면 Google이 계정을 잠글 수 있다.
 * 로그인 중의 4xx는 Gmail의 일시적인 문제일 수 있어, 시도가 너무 많다는 답(454 4.7.0 Too many login attempts)과
 * 정책 때문에 연결을 닫은 경우(421 4.7.x)만 넣는다.
 * (550 5.4.5: 하루 한도 초과, 4.7.28/5.7.28: 너무 잦은 발송. 받는 사람 쪽 한도인 4.2.1·4.2.2·5.2.2는 넣지 않는다)
 */
export function isAccountError(e: unknown) {
  const { code, responseCode, response } = (e ?? {}) as { code?: unknown; responseCode?: unknown; response?: unknown };
  if (typeof response === "string" && /^\d{3}[ -](5\.4\.5|[45]\.7\.28)\b|too many login attempts/i.test(response)) return true;
  if (typeof responseCode === "number" && responseCode < 500) return code === "EAUTH" && typeof response === "string" && /^421[ -]4\.7\./.test(response);
  return code === "EAUTH" || [530, 534, 535].includes(responseCode as number);
}

/** Resend가 API 키나 계정의 발송 한도 때문에 거절한 오류 이름 (잠깐의 속도 제한인 rate_limit_exceeded는 넣지 않는다) */
const RESEND_ACCOUNT_ERRORS = [
  "missing_api_key",
  "invalid_api_key",
  "restricted_api_key",
  "suspended_api_key",
  "invalid_permission",
  "daily_quota_exceeded",
  "monthly_quota_exceeded",
];

/**
 * Resend가 API 키나 계정 문제로 거절했는지. 없거나 지운 키는 전용 이름이 아니라 validation_error로 온다
 * (발송은 401, Authorization 헤더가 잘못되면 400. https://resend.com/docs/api-reference/errors).
 * 401은 모두 인증 실패이므로 이름과 상관없이 넣고, 400은 필드 오류와 이름이 같아 문구로 가린다.
 */
function isResendAccountError({ name, message, statusCode }: { name: string; message: string; statusCode: number | null }) {
  return statusCode === 401 || RESEND_ACCOUNT_ERRORS.includes(name) || (name === "validation_error" && /^api key is invalid/i.test(message));
}

/**
 * 받는 주소 하나의 문제로 거절된 오류인지. 분명하지 않으면 보내는 쪽 문제로 보고 false를 돌려준다 (서비스 전체 실패 상한에 센다).
 * SMTP는 어느 명령에서 거절됐는지와 세부 코드(RFC 3463)를 함께 본다. MAIL FROM의 거절은 같은 코드라도 보내는 주소의 문제다.
 * - X.1.x: 받는 주소·도메인이 없거나 잘못됨 (X.1.7·X.1.8은 보내는 주소라 제외). X.1.0은 뜻이 넓어 RCPT TO에서만 본다
 * - X.2.x: 받는 메일함이 꺼졌거나, 가득 찼거나, 너무 자주 받음 (5.2.3은 메일 크기라 제외)
 * - 5.5.2·5.5.4: 문법 오류. RCPT TO에서만 받는 주소의 문제다
 * - 세부 코드가 없는 거절, 정책 거절(X.7.x), 421(연결 종료)은 보내는 쪽 문제일 수 있어 제외한다
 * nodemailer가 보내기 전에 거른 받는 주소는 응답 없이 command가 "API"인 EENVELOPE로 온다.
 * Resend는 to 필드의 validation_error만 넣는다 (도메인 미인증 같은 우리 설정 문제도 같은 이름으로 온다).
 */
export function isRecipientError(e: unknown) {
  if (isAccountError(e)) return false;
  const { name, code, command, message, response, responseCode, statusCode, rejectedErrors } = (e ?? {}) as Record<string, unknown>;
  if (name === "validation_error")
    return (statusCode === 400 || statusCode === 422) && typeof message === "string" && /^invalid `to` field/i.test(message);
  if (code === "EENVELOPE" && command === "API")
    return (Array.isArray(rejectedErrors) && rejectedErrors.length > 0) || (typeof message === "string" && message.startsWith("Invalid recipient "));
  if (typeof response !== "string" || responseCode === 421) return false;
  const status = /^[45]\d\d[ -]([45]\.\d{1,3}\.\d{1,3})\b/.exec(response)?.[1];
  if (!status) return false;
  if (command === "RCPT TO" && /^([45]\.1\.0|5\.5\.[24])$/.test(status)) return true;
  return (command === "RCPT TO" || command === "DATA") && /^[45]\.(1\.([1-6]|10)|2\.[0124])$/.test(status);
}

/** 확실한 실패를 원인에 맞는 오류로 바꾼다 */
function failureOf(e: unknown, account: boolean) {
  const message = (e as { message?: unknown } | null)?.message;
  return new (account ? MailAccountError : isRecipientError(e) ? MailRecipientError : Error)(typeof message === "string" ? message : "메일 발송 실패");
}

/**
 * 서버가 메일을 받지 않은 것이 확실한 오류인지.
 * nodemailer(8.0.11)는 시간 초과·끊김 오류의 command를 연결 때든 본문을 다 보낸 뒤든 똑같이 "CONN"으로 남긴다.
 * 그래서 오류만으로는 단계를 알 수 없고, 본문을 보내기 시작했는지(bodyStarted)를 함께 봐야 한다.
 * - 본문 전(연결·인사·로그인·MAIL/RCPT/DATA 명령): 받지 않았다
 * - EENVELOPE: 본문 전 단계의 거절. nodemailer가 거절 직후 본문 스트림을 버리려고 읽어서 bodyStarted가 참일 수 있다
 * - 본문 뒤라도 4xx·5xx 응답: 서버가 거절했다
 * - 그 밖(본문 뒤 시간 초과·끊김 등): 받았을 수 있다
 */
export function definitelyNotAccepted(e: unknown, bodyStarted: boolean) {
  if (!bodyStarted) return true;
  const { code, responseCode } = (e ?? {}) as { code?: unknown; responseCode?: unknown };
  return code === "EENVELOPE" || (typeof responseCode === "number" && responseCode >= 400 && responseCode < 600);
}

/**
 * 서버가 연결을 닫겠다고 알린 응답인지. Gmail은 한동안 쉰 연결을 421이나 451 4.4.2로 닫는데,
 * 이 안내가 다음 메일의 MAIL FROM 응답으로 읽히면 EENVELOPE, 기다리던 응답이 없을 때 읽히면 EPROTOCOL이 된다.
 * 메일이 아니라 연결의 문제이므로 새 연결로는 보낼 수 있다. (451의 다른 세부 코드는 일시적인 거절이라 제외)
 */
export function isClosingNotice(e: unknown) {
  const { code, responseCode, response } = (e ?? {}) as { code?: unknown; responseCode?: unknown; response?: unknown };
  return code === "EPROTOCOL" || responseCode === 421 || (typeof response === "string" && /^451[ -]4\.4\.2\b/.test(response));
}

const GMAIL_SMTP = {
  host: "smtp.gmail.com",
  port: 465,
  secure: true,
  // 응답이 없을 때 오래 붙잡혀 있지 않도록 짧게 끊는다. 다시 보내기까지 해도 재요청 쿨다운(60초) 안에 끝난다.
  // (풀에서 쉬는 연결도 socketTimeout이 지나면 닫힌다)
  connectionTimeout: 5_000,
  greetingTimeout: 5_000,
  socketTimeout: 10_000,
};

function poolOptions(user: string, pass: string): SMTPPool.Options {
  return { ...GMAIL_SMTP, auth: { user, pass }, pool: true, maxConnections: 3, maxRequeues: 1 };
}

/**
 * 본문을 서버로 보내기 시작할 때 메일에 넣어 둔 onBodyStart를 부르게 한다.
 * nodemailer는 서버가 DATA 명령을 받아들인 뒤에야 본문 스트림을 pipe로 연결하므로 그 순간을 잡는다.
 * (스트림을 읽는 시점은 연결 전에 미리 채워질 수 있어 기준이 되지 못한다)
 */
function trackBody<T extends Transporter>(transporter: T): T {
  transporter.use("stream", (mail, done) => {
    const { onBodyStart } = mail.data as { onBodyStart?: () => void };
    const createReadStream = mail.message.createReadStream.bind(mail.message);
    mail.message.createReadStream = (options) => {
      const stream = createReadStream(options);
      const pipe = stream.pipe.bind(stream);
      stream.pipe = (destination, pipeOptions) => {
        onBodyStart?.();
        return pipe(destination, pipeOptions);
      };
      return stream;
    };
    done();
  });
  return transporter;
}

let gmail: { key: string; transporter: Transporter } | undefined;

function gmailTransporter(user: string, pass: string) {
  const cacheKey = `${user}:${pass}`;
  if (gmail?.key !== cacheKey) {
    gmail?.transporter.close();
    gmail = {
      key: cacheKey,
      // 맺은 연결을 다음 발송에 다시 써서 TLS 연결·인사·로그인 왕복을 줄인다.
      // 동시에 몰린 메일이 한 줄로 오래 기다리지 않도록 연결은 몇 개까지 나란히 쓴다.
      // 보내는 중 연결이 닫혔을 때 풀이 다시 줄 세우는 것은 한 번까지만 (기본값은 끝없이 반복한다).
      transporter: trackBody(nodemailer.createTransport(poolOptions(user, pass))),
    };
  }
  return gmail.transporter;
}

async function sendViaGmail(mail: Mail, user: string, pass: string) {
  // Gmail은 보낸 사람 주소를 로그인한 계정으로 바꾸므로 표시 이름만 Allo로 붙인다
  let bodyStarted = false;
  const message = {
    from: { name: "Allo", address: user },
    to: mail.to,
    subject: mail.subject,
    html: mail.html,
    text: mail.text,
    onBodyStart: () => {
      bodyStarted = true;
    },
  };
  try {
    try {
      await gmailTransporter(user, pass).sendMail(message);
    } catch (e) {
      // 본문을 보내기 시작한 뒤라면 Gmail이 이미 받았을 수 있으므로 다시 보내지 않는다 (같은 메일이 두 통 간다)
      // (EENVELOPE는 본문 전 단계의 거절이다. bodyStarted가 참이어도 버리려고 읽은 것이다: definitelyNotAccepted 참고)
      const beforeBody = !bodyStarted || (e as { code?: unknown } | null)?.code === "EENVELOPE";
      if (!beforeBody || !(isConnectionError(e) || isClosingNotice(e))) throw e;
      bodyStarted = false; // 버리려고 읽은 표시가 남아 있으면 다시 보낸 결과를 잘못 판단한다
      // 쉬는 동안(서버 일시 정지, 유휴 시간 초과 등) 끊긴 연결을 다시 썼을 수 있다: 이 메일만 따로 새 연결로 한 번 다시 보낸다.
      // 공유 풀은 닫지 않는다(다른 요청의 메일이 줄 서 있을 수 있고, 풀은 끊긴 연결을 스스로 버린다).
      console.warn("Gmail SMTP 연결 오류, 새 연결로 다시 보냅니다", errorLabel(e));
      const once = trackBody(nodemailer.createTransport({ ...GMAIL_SMTP, auth: { user, pass } }));
      try {
        await once.sendMail(message);
      } finally {
        once.close();
      }
    }
  } catch (e) {
    if (!definitelyNotAccepted(e, bodyStarted)) {
      console.error("메일 발송 결과를 알 수 없음 (Gmail SMTP)", errorLabel(e));
      throw new MailUncertainError(e instanceof Error ? e.message : "메일 발송 결과를 알 수 없음");
    }
    console.error("메일 발송 실패 (Gmail SMTP)", errorLabel(e));
    throw failureOf(e, isAccountError(e));
  }
}

async function sendViaResend(mail: Mail, key: string) {
  const resend = new Resend(key);
  const { error } = await resend.emails.send({
    from: process.env.EMAIL_FROM || "Allo <onboarding@resend.dev>",
    to: mail.to,
    subject: mail.subject,
    html: mail.html,
    text: mail.text,
  });
  if (error) {
    // 응답을 받지 못했거나(statusCode 없음) 5xx면 Resend가 이미 받았을 수 있다. 확실한 실패는 4xx 거절뿐이다
    if (!(typeof error.statusCode === "number" && error.statusCode < 500)) {
      console.error("메일 발송 결과를 알 수 없음 (Resend)", errorLabel(error));
      throw new MailUncertainError(error.message);
    }
    console.error("메일 발송 실패 (Resend)", errorLabel(error));
    throw failureOf(error, isResendAccountError(error));
  }
}

export const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

export function verificationMail(to: string, code: string, purpose: VerificationPurpose): Mail {
  const what = { SIGNUP: "회원가입", CHANGE_EMAIL: "이메일 변경", LOGIN_DEVICE: "새 기기 로그인" }[purpose];
  const subject = `[Allo] ${what} 인증번호 ${code}`;
  const text = `Allo ${what} 인증번호는 ${code} 입니다.\n10분 안에 입력해 주세요.\n본인이 요청하지 않았다면 이 메일을 무시하세요.`;
  const html = `<!doctype html><html><body style="margin:0;background:#f8fafc;font-family:-apple-system,'Apple SD Gothic Neo','Malgun Gothic',sans-serif">
<div style="max-width:440px;margin:32px auto;background:#fff;border:1px solid #e2e8f0;border-radius:16px;padding:32px">
  <div style="display:inline-block;width:36px;height:36px;line-height:36px;text-align:center;border-radius:10px;background:#eaf0f7;color:#194a8c;font-weight:800">A</div>
  <h1 style="font-size:18px;margin:20px 0 8px;color:#0f172a">${esc(what)} 인증번호</h1>
  <p style="font-size:14px;color:#475569;margin:0 0 20px">아래 인증번호를 Allo 화면에 입력해 주세요. 10분 동안 유효합니다.</p>
  <div style="font-size:32px;font-weight:700;letter-spacing:8px;color:#1f5aa8;background:#eff4fa;border-radius:12px;padding:16px;text-align:center">${esc(code)}</div>
  <p style="font-size:12px;color:#94a3b8;margin:20px 0 0">본인이 요청하지 않았다면 이 메일을 무시하세요.</p>
</div></body></html>`;
  return { to, subject, html, text };
}
