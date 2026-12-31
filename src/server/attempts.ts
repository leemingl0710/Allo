import "server-only";
import { after } from "next/server";
import { db } from "@/lib/db";
import { verifyPassword } from "@/lib/password-hash";
import { currentPasswordRules, pruneRateLimit, type RateRule, takeRateLimit } from "@/lib/rate-limit";
import { UserError } from "./action-utils";

/**
 * 시도 한 번을 먼저 기록하고 통과 여부를 돌려준다. 확인하기 전에 기록하므로 동시에 여러 번 보내도 정해진 횟수까지만 통과한다.
 * 성공한 시도를 세지 않으려면 refund를 부른다. 기록은 응답을 보낸 뒤에 지우고, 지우지 못하면 그 기록은 제한 시간 동안만 세어진다.
 */
export async function takeAttempt(rules: RateRule[]): Promise<{ limited: string } | { limited: null; refund: () => void }> {
  if (rules.length === 0) return { limited: null, refund: () => {} };
  const taken = await takeRateLimit(db, rules);
  if (taken.limited !== null) return taken;
  after(() => pruneRateLimit(db).catch(() => console.error("요청 제한 기록 정리 실패")));
  return {
    limited: null,
    refund: () =>
      after(async () => {
        await db.rateLimitHit
          .deleteMany({ where: { id: { in: taken.hitIds } } })
          .catch(() => console.error("성공한 시도의 기록 삭제 실패"));
      }),
  };
}

/** 로그인한 사용자의 현재 비밀번호를 확인한다. 틀리면 message를, 여러 번 틀렸으면 기다릴 시간을 알린다 */
export async function verifyCurrentPassword(userId: string, password: string, message: string) {
  const attempt = await takeAttempt(currentPasswordRules(userId));
  if (attempt.limited !== null) throw new UserError(attempt.limited);
  const { passwordHash } = await db.user.findUniqueOrThrow({ where: { id: userId }, select: { passwordHash: true } });
  if (!(await verifyPassword(password, passwordHash)).ok) throw new UserError(message);
  attempt.refund();
}
