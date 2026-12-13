import "server-only";
import { createHash, randomInt } from "node:crypto";
import type { Prisma, VerificationPurpose } from "@prisma/client";
import { db } from "@/lib/db";
import { sendMail, verificationMail } from "@/lib/email";

export const CODE_TTL_MIN = 10;
export const RESEND_COOLDOWN_SEC = 60;
export const MAX_ATTEMPTS = 5;

export class VerificationError extends Error {}

function hashCode(email: string, code: string) {
  return createHash("sha256")
    .update(`${email.toLowerCase()}:${code}:${process.env.AUTH_SECRET ?? ""}`)
    .digest("hex");
}

/**
 * 인증번호가 속한 범위. 이메일 변경은 요청한 사용자별로 따로 관리해서
 * 다른 계정이 같은 주소로 요청해도 서로의 번호를 지우거나 쿨다운에 묶지 않는다.
 */
function scopeOf(email: string, purpose: VerificationPurpose, userId?: string) {
  return { email, purpose, userId: purpose === "CHANGE_EMAIL" ? (userId ?? null) : null };
}

/** 인증번호를 만들어 메일로 보낸다. 같은 범위의 이전 번호는 무효가 된다. */
export async function issueCode(email: string, purpose: VerificationPurpose, userId?: string) {
  if (purpose === "CHANGE_EMAIL" && !userId) throw new Error("CHANGE_EMAIL requires userId");
  const scope = scopeOf(email, purpose, userId);
  const code = String(randomInt(0, 1_000_000)).padStart(6, "0");
  const created = await db.$transaction(async (tx) => {
    // 같은 주소의 동시 요청을 줄 세워 쿨다운 확인과 발급을 원자적으로 만든다
    const lockKey = `verify:${purpose}:${email}`;
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${lockKey}))`;
    // 쿨다운은 주소 단위: 여러 계정이 같은 주소로 메일을 쏟아붓지 못하게 한다 (번호 자체는 사용자별로 보관)
    const recent = await tx.emailVerification.findFirst({
      where: { email, purpose },
      orderBy: { createdAt: "desc" },
      select: { createdAt: true },
    });
    if (recent) {
      const wait = RESEND_COOLDOWN_SEC - Math.floor((Date.now() - recent.createdAt.getTime()) / 1000);
      if (wait > 0) throw new VerificationError(`${wait}초 후에 다시 요청할 수 있습니다.`);
    }
    await tx.emailVerification.deleteMany({ where: scope });
    return tx.emailVerification.create({
      data: {
        ...scope,
        codeHash: hashCode(email, code),
        expiresAt: new Date(Date.now() + CODE_TTL_MIN * 60_000),
      },
      select: { id: true },
    });
  });
  try {
    await sendMail(verificationMail(email, code, purpose));
  } catch {
    // 발송 실패 시 쿨다운에 묶이지 않도록 방금 만든 기록을 지운다
    await db.emailVerification.deleteMany({ where: { id: created.id } });
    throw new VerificationError("인증 메일을 보내지 못했습니다. 잠시 후 다시 시도해 주세요.");
  }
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
