import "server-only";
import { createHash, randomInt } from "node:crypto";
import { headers } from "next/headers";
import { after } from "next/server";
import type { Prisma, VerificationPurpose } from "@prisma/client";
import { db } from "@/lib/db";
import { MailAccountError, MailRecipientError, MailUncertainError, mailConfigured, sendMail, sendsRealMail, verificationMail } from "@/lib/email";
import { errorLabel } from "@/lib/error-label";
import { hashSecret } from "@/lib/signed-out";
import {
  checkFailureLimit,
  clientIp,
  MAIL_DOWN_MESSAGE,
  MAIL_PAUSE_RULE,
  loginCodeMailRule,
  mailFailureRules,
  mailRules,
  pruneRateLimit,
  recipientFailureRules,
  refundRateLimit,
  takeRateLimit,
} from "@/lib/rate-limit";
// 발송 실패 뒤 재요청 대기(초)와 실패 문구는 화면과 함께 쓴다. 대기는 짧게 두되 0이면 실패하는 주소로 요청을 쏟아부을 수 있다.
import { FAILED_RETRY_SEC, SEND_FAILED_MESSAGE } from "@/lib/wait-send";

export const CODE_TTL_MIN = 10;
export const RESEND_COOLDOWN_SEC = 60;
/** 새 기기 로그인 인증번호를 한 계정에 새로 보내는 간격. CODE_TTL_MIN보다 짧아서, 이 간격 때문에 새로 보내지 않을 때는 늘 쓸 수 있는 번호가 있다 */
export const LOGIN_CODE_COOLDOWN_SEC = 5 * 60;
export const MAX_ATTEMPTS = 5;

export class VerificationError extends Error {}

function hashCode(email: string, code: string) {
  return createHash("sha256")
    .update(`${email.toLowerCase()}:${code}:${hashSecret()}`)
    .digest("hex");
}

/**
 * 인증번호가 속한 범위. 이메일 변경은 요청한 사용자별로 따로 관리해서
 * 다른 계정이 같은 주소로 요청해도 서로의 번호를 지우거나 쿨다운에 묶지 않는다.
 */
function scopeOf(email: string, purpose: VerificationPurpose, userId?: string) {
  return { email, purpose, userId: purpose === "CHANGE_EMAIL" ? (userId ?? null) : null };
}

/**
 * 인증번호를 만들어 메일로 보낸다. 같은 범위의 이전 번호는 무효가 된다.
 * 주소별 쿨다운에 더해 요청자(IP·사용자)별 횟수와 전체 발송량도 제한한다 (src/lib/rate-limit.ts).
 * 발송이 확실히 실패한 요청은 그 횟수에서 빼고, 실패 횟수로 따로 제한한다.
 * 받는 주소의 문제로 실패한 요청은 실제로 한 번 보낸 것이므로 성공한 발송처럼 횟수에 그대로 두고, 서비스 전체 실패 상한에는 세지 않는다.
 * 메일 계정 문제(로그인 실패, 한도 초과)로 실패하면 몇 분 동안 발송을 멈추고, 그동안의 요청은 바로 실패로 알린다.
 * 메일은 응답 뒤에 보낸다. 발송 설정이 없으면 바로 오류를 내고, 응답 뒤 발송 결과는 기록에 남겨
 * 화면이 sendStatus로 확인한다(실패면 번호 확인 때도 다시 요청하라고 알린다).
 * 돌려주는 id는 발송 결과를 물어볼 때 쓴다 (주소만으로는 남의 가입 진행 여부를 알 수 없게).
 * 새 기기 로그인은 부르는 쪽이 미리 알려 준 id로 기록하고, 이전 번호를 지우지 않는다. IP별 횟수는 부르는 쪽이 세고(loginCodeRules), 여기서는 계정별 발송 수를 제한한다.
 */
export async function issueCode(email: string, purpose: VerificationPurpose, userId?: string, requestId?: string) {
  if (purpose === "CHANGE_EMAIL" && !userId) throw new Error("CHANGE_EMAIL requires userId");
  if (!mailConfigured()) {
    console.error("메일 발송 설정이 없습니다. GMAIL_USER/GMAIL_APP_PASSWORD 또는 RESEND_API_KEY를 설정하세요.");
    throw new VerificationError(MAIL_DOWN_MESSAGE);
  }
  const scope = scopeOf(email, purpose, userId);
  const by = { ip: clientIp(await headers()), userId: scope.userId ?? undefined, realMail: sendsRealMail() };
  const forLogin = purpose === "LOGIN_DEVICE";
  const rules = forLogin ? [loginCodeMailRule(email), ...mailRules(by).filter((r) => !r.key.startsWith("ip:"))] : mailRules(by);
  const failureRules = mailFailureRules({ ...by, email }).filter((r) => !forLogin || !r.key.startsWith("fail-ip:"));
  const code = String(randomInt(0, 1_000_000)).padStart(6, "0");
  const created = await db.$transaction(async (tx) => {
    // 같은 주소의 동시 요청을 줄 세워 쿨다운 확인과 발급을 원자적으로 만든다
    const lockKey = `verify:${purpose}:${email}`;
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${lockKey}))`;
    // 쿨다운은 주소 단위: 여러 계정이 같은 주소로 메일을 쏟아붓지 못하게 한다 (번호 자체는 사용자별로 보관)
    // 발송에 실패한 기록은 메일이 가지 않았으므로 실패한 때부터 FAILED_RETRY_SEC만 기다리게 한다
    // (둘 다 찍힌 기록은 메일이 갔을 수 있으므로 원래 쿨다운을 지킨다)
    const recent = await tx.emailVerification.findFirst({
      where: { email, purpose, ...(forLogin ? { codeHash: { not: "" } } : {}) }, // 번호 없는 기록은 openLoginRequest가 만든 것
      orderBy: { createdAt: "desc" },
      select: { createdAt: true, sentAt: true, sendFailedAt: true },
    });
    if (recent) {
      const since = (d: Date) => Math.floor((Date.now() - d.getTime()) / 1000);
      const wait = recent.sendFailedAt && !recent.sentAt
        ? FAILED_RETRY_SEC - since(recent.sendFailedAt)
        : (forLogin ? LOGIN_CODE_COOLDOWN_SEC : RESEND_COOLDOWN_SEC) - since(recent.createdAt);
      if (wait > 0) throw new VerificationError(`${wait}초 후에 다시 요청할 수 있습니다.`);
    }
    // 이전 번호를 지우기 전에 확인한다: 제한에 걸려도 이미 받은 번호는 계속 쓸 수 있다
    const failing = await checkFailureLimit(tx, [MAIL_PAUSE_RULE, ...failureRules]);
    if (failing) throw new VerificationError(failing);
    const taken = await takeRateLimit(tx, rules);
    if (taken.limited !== null) throw new VerificationError(taken.limited);
    if (!forLogin) await tx.emailVerification.deleteMany({ where: scope });
    const { id } = await tx.emailVerification.create({
      data: {
        ...(requestId ? { id: requestId } : {}),
        ...scope,
        codeHash: hashCode(email, code),
        expiresAt: new Date(Date.now() + CODE_TTL_MIN * 60_000),
      },
      select: { id: true },
    });
    return { id, hitIds: taken.hitIds };
    // 전체 발송량 잠금에서 여러 요청이 줄을 설 수 있어 기본값(대기 2초 · 실행 5초)보다 길게 둔다
  }, { maxWait: 10_000, timeout: 15_000 });
  after(() => pruneRateLimit(db).catch((err) => console.error("요청 제한 기록 정리 실패", errorLabel(err))));
  // SMTP 왕복(2~4초)을 기다리지 않고 바로 응답한다. 실제 발송은 응답을 보낸 뒤에 이어서 한다.
  after(async () => {
    let paused = false;
    try {
      // 요청을 받은 뒤에 먼저 보낸 메일이 계정 문제로 실패했으면 보내지 않는다 (확인하지 못하면 그대로 보낸다)
      paused = !!(await checkFailureLimit(db, [MAIL_PAUSE_RULE]).catch(() => null));
      if (paused) throw new Error("메일 계정 문제로 발송을 잠시 멈춘 상태입니다.");
      await sendMail(verificationMail(email, code, purpose));
    } catch (e) {
      console.error("인증 메일 발송 실패", errorLabel(e));
      // 실패를 남겨 두면 화면과 번호 확인에서 다시 요청하라고 알리고, 재요청 대기도 짧아진다
      // 메일이 갔는지 알 수 없으면 두 시각을 모두 남긴다 (sendStatus의 unknown)
      const now = new Date();
      const uncertain = e instanceof MailUncertainError;
      const data = uncertain ? { sentAt: now, sendFailedAt: now } : { sendFailedAt: now };
      await db.emailVerification
        .updateMany({ where: { id: created.id }, data })
        .catch((err) => console.error("인증 메일 발송 실패 기록 저장 실패", errorLabel(err)));
      // 메일이 나가지 않았으므로 요청 횟수를 돌려준다. 나갔을 수 있으면 발송 한도를 썼을 수 있어 그대로 센다
      // 받는 주소의 문제면 실제로 한 번 보낸 것이므로 성공한 발송처럼 그대로 세고, 실패로도 센다
      // 멈춘 동안 보내 보지도 않은 요청은 실패로도 세지 않는다 (세면 멈춤이 계속 늘어나고 요청자만 막힌다)
      const recipient = e instanceof MailRecipientError;
      let failures = failureRules;
      if (paused) failures = [];
      else if (e instanceof MailAccountError) failures = [...failureRules, MAIL_PAUSE_RULE];
      else if (recipient) failures = recipientFailureRules(failureRules);
      if (!uncertain)
        await db
          .$transaction((tx) => refundRateLimit(tx, recipient ? [] : created.hitIds, failures), { maxWait: 10_000 })
          .catch((err) => console.error("요청 제한 기록 되돌리기 실패", errorLabel(err)));
      return;
    }
    await db.emailVerification
      .updateMany({ where: { id: created.id }, data: { sentAt: new Date() } })
      .catch((err) => console.error("인증 메일 발송 기록 저장 실패", errorLabel(err)));
  });
  return created.id;
}

/**
 * 만료되고 하루가 지난 인증 기록을 지운다 (알림 작업이 부른다).
 * 재요청 대기(RESEND_COOLDOWN_SEC)와 발송 결과(sendStatus)는 만료 전에만 쓰고,
 * 하루 동안은 남겨 두어 늦게 입력해도 "만료되었습니다"라고 알린다.
 */
export async function deleteExpiredVerifications(now = new Date()) {
  const { count } = await db.emailVerification.deleteMany({ where: { expiresAt: { lt: new Date(now.getTime() - 24 * 60 * 60_000) } } });
  return count;
}

export type SendStatus = "pending" | "sent" | "failed" | "unknown" | "none";

/**
 * issueCode가 돌려준 인증 기록의 메일 발송 결과. 응답 뒤에 보내므로 화면이 이것으로 성공·실패를 확인한다.
 * 이메일 변경은 요청한 사용자 것만 보인다.
 */
export async function sendStatus(id: string, purpose: VerificationPurpose, userId?: string): Promise<SendStatus> {
  const v = await db.emailVerification.findFirst({
    where: { id, purpose, ...(purpose === "CHANGE_EMAIL" ? { userId: userId ?? "" } : {}) },
    select: { sentAt: true, sendFailedAt: true },
  });
  if (!v) return "none";
  if (v.sentAt && v.sendFailedAt) return "unknown";
  return v.sendFailedAt ? "failed" : v.sentAt ? "sent" : "pending";
}

/**
 * 인증번호 확인. 맞으면 인증 기록 id를 돌려준다(소모는 consumeCode로).
 * 비교 전에 시도 횟수를 조건부로 먼저 올려서, 동시에 많이 보내도 MAX_ATTEMPTS번까지만 비교된다.
 */
export async function checkCode(email: string, purpose: VerificationPurpose, code: string, userId?: string) {
  const v = await db.emailVerification.findFirst({
    where: scopeOf(email, purpose, userId),
    orderBy: { createdAt: "desc" },
  });
  if (!v) throw new VerificationError("인증번호를 먼저 요청해 주세요.");
  if (v.expiresAt < new Date()) throw new VerificationError("인증번호가 만료되었습니다. 다시 요청해 주세요.");
  const bumped = await db.emailVerification.updateMany({
    where: { id: v.id, attempts: { lt: MAX_ATTEMPTS } },
    data: { attempts: { increment: 1 } },
  });
  if (bumped.count === 0) throw new VerificationError("시도 횟수를 초과했습니다. 인증번호를 다시 요청해 주세요.");
  if (!/^\d{6}$/.test(code) || hashCode(email, code) !== v.codeHash) {
    // 발송 실패로 기록됐어도 번호가 맞으면 받아 준다. 메일이 갔을 수도 있는 기록이면 번호가 틀렸다고만 알린다
    if (v.sendFailedAt && !v.sentAt) throw new VerificationError(SEND_FAILED_MESSAGE);
    const left = MAX_ATTEMPTS - (v.attempts + 1);
    throw new VerificationError(left > 0 ? `인증번호가 올바르지 않습니다. (남은 시도 ${left}회)` : "시도 횟수를 초과했습니다. 인증번호를 다시 요청해 주세요.");
  }
  // 맞힌 확인은 시도 횟수로 치지 않는다
  await db.emailVerification.updateMany({ where: { id: v.id, attempts: { gt: 0 } }, data: { attempts: { decrement: 1 } } });
  return v.id;
}

/** 확인된 인증번호를 소모한다. 계정 생성·변경과 같은 트랜잭션에서 호출해 실패 시 함께 되돌린다. */
export async function consumeCode(tx: Prisma.TransactionClient, id: string) {
  const { count } = await tx.emailVerification.deleteMany({ where: { id } });
  if (count === 0) throw new VerificationError("인증번호가 이미 사용되었습니다. 다시 요청해 주세요.");
}

/** 새 번호를 보내지 않은 새 기기 로그인 요청의 기록. 이 요청으로도 그 계정에 이미 보낸 번호를 입력할 수 있게 시도 횟수만 센다 */
export async function openLoginRequest(id: string, email: string) {
  await db.emailVerification.create({
    data: { id, email, purpose: "LOGIN_DEVICE", codeHash: "", expiresAt: new Date(Date.now() + CODE_TTL_MIN * 60_000) },
  });
}

/**
 * 새 기기 로그인 인증번호 확인. id는 요청할 때 받은 값이고, 계정이 없으면 email을 null로 넘긴다.
 * 시도 횟수는 요청(id)마다 세고, 번호는 그 계정에 보낸 것 가운데 만료되지 않은 것이면 어느 것이든 받는다:
 * 다른 브라우저의 요청이 섞여도 메일함에 있는 번호로 로그인할 수 있게.
 * 왜 맞지 않는지는 알리지 않는다: 계정이 없는 경우와 구별되지 않게, 하는 일도 똑같이 한다.
 * 맞힌 확인도 시도 횟수로 센다. 요청 하나로 MAX_ATTEMPTS번까지이고, 비밀번호를 확인하는 횟수는 계정마다 따로 제한한다 (loginByCodeRules).
 */
export async function checkLoginCode(id: string, email: string | null, code: string) {
  const live = { email: email ?? "", purpose: "LOGIN_DEVICE" as const, expiresAt: { gt: new Date() } };
  const { count } = await db.emailVerification.updateMany({
    where: { ...live, id, attempts: { lt: MAX_ATTEMPTS } },
    data: { attempts: { increment: 1 } },
  });
  const sent = await db.emailVerification.findFirst({ where: { ...live, codeHash: hashCode(live.email, code) }, select: { id: true } });
  return count === 1 && sent !== null;
}

/** 로그인에 쓴 인증번호를 소모한다. 동시에 온 요청이 먼저 썼으면 false. 그 계정의 다른 새 기기 로그인 번호와 요청도 함께 지운다 */
export async function consumeLoginCode(email: string, code: string) {
  const { count } = await db.emailVerification.deleteMany({ where: { email, purpose: "LOGIN_DEVICE", codeHash: hashCode(email, code) } });
  if (count === 0) return false;
  await db.emailVerification.deleteMany({ where: { email, purpose: "LOGIN_DEVICE" } });
  return true;
}
