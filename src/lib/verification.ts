import "server-only";
import { createHash, randomInt } from "node:crypto";
import type { VerificationPurpose } from "@prisma/client";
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

/** 인증번호를 만들어 메일로 보낸다. 같은 이메일·용도의 이전 번호는 무효가 된다. */
export async function issueCode(email: string, purpose: VerificationPurpose, userId?: string) {
  const recent = await db.emailVerification.findFirst({
    where: { email, purpose },
    orderBy: { createdAt: "desc" },
    select: { createdAt: true },
  });
  if (recent) {
    const wait = RESEND_COOLDOWN_SEC - Math.floor((Date.now() - recent.createdAt.getTime()) / 1000);
    if (wait > 0) throw new VerificationError(`${wait}초 후에 다시 요청할 수 있습니다.`);
  }
  const code = String(randomInt(0, 1_000_000)).padStart(6, "0");
  await db.$transaction([
    db.emailVerification.deleteMany({ where: { email, purpose } }),
    db.emailVerification.create({
      data: {
        email,
        purpose,
        userId: userId ?? null,
        codeHash: hashCode(email, code),
        expiresAt: new Date(Date.now() + CODE_TTL_MIN * 60_000),
      },
    }),
  ]);
  try {
    await sendMail(verificationMail(email, code, purpose));
  } catch {
    // 발송 실패 시 쿨다운에 묶이지 않도록 기록을 지운다
    await db.emailVerification.deleteMany({ where: { email, purpose } });
    throw new VerificationError("인증 메일을 보내지 못했습니다. 잠시 후 다시 시도해 주세요.");
  }
}

/**
 * 인증번호 확인. consume=true면 확인 후 삭제(가입·변경 완료 시).
 * 틀리면 시도 횟수를 늘리고, 초과하면 무효화한다.
 */
export async function checkCode(
  email: string,
  purpose: VerificationPurpose,
  code: string,
  opts: { consume?: boolean; userId?: string } = {},
) {
  const v = await db.emailVerification.findFirst({ where: { email, purpose }, orderBy: { createdAt: "desc" } });
  if (!v || (opts.userId && v.userId !== opts.userId)) throw new VerificationError("인증번호를 먼저 요청해 주세요.");
  if (v.expiresAt < new Date()) throw new VerificationError("인증번호가 만료되었습니다. 다시 요청해 주세요.");
  if (v.attempts >= MAX_ATTEMPTS) throw new VerificationError("시도 횟수를 초과했습니다. 인증번호를 다시 요청해 주세요.");
  if (!/^\d{6}$/.test(code) || hashCode(email, code) !== v.codeHash) {
    const updated = await db.emailVerification.update({ where: { id: v.id }, data: { attempts: { increment: 1 } } });
    const left = MAX_ATTEMPTS - updated.attempts;
    throw new VerificationError(left > 0 ? `인증번호가 올바르지 않습니다. (남은 시도 ${left}회)` : "시도 횟수를 초과했습니다. 인증번호를 다시 요청해 주세요.");
  }
  if (opts.consume) await db.emailVerification.delete({ where: { id: v.id } });
}
