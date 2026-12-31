import "server-only";
import { after } from "next/server";
import { db } from "@/lib/db";
import { errorLabel } from "@/lib/error-label";
import { hashPassword, verifyPassword } from "@/lib/password-hash";
import { currentPasswordRules, pruneRateLimit, type RateRule, takeRateLimit } from "@/lib/rate-limit";
import { UserError } from "./action-utils";

/**
 * 시도 한 번을 먼저 기록하고 통과 여부를 돌려준다. 확인하기 전에 기록하므로 동시에 여러 번 보내도 정해진 횟수까지만 통과한다.
 * 성공한 시도를 세지 않으려면 refund를 부른다. 기록은 응답을 보낸 뒤에 지우고, 지우지 못하면 그 기록은 제한 시간 동안만 세어진다.
 */
export async function takeAttempt(rules: RateRule[]): Promise<{ limited: string; ruleKey: string } | { limited: null; refund: () => void }> {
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

/**
 * 비밀번호가 그 계정의 것인지 본다 (계정이 없으면 user에 null). 맞았는데 예전 방식의 해시면 응답을 보낸 뒤에 새 해시로 바꿔 저장한다.
 * 비밀번호는 그대로이므로 세션은 끊지 않고, 바꾸지 못해도 다음에 비밀번호를 확인할 때 다시 바꾼다.
 */
export async function checkPassword(user: { id: string; passwordHash: string } | null, password: string) {
  const { ok, needsRehash } = await verifyPassword(password, user?.passwordHash ?? null);
  if (user && ok && needsRehash) {
    const { id, passwordHash } = user;
    after(async () => {
      try {
        const upgraded = await hashPassword(password);
        // 그 사이에 비밀번호를 바꿨으면 덮어쓰지 않는다
        await db.user.updateMany({ where: { id, passwordHash }, data: { passwordHash: upgraded } });
      } catch (e) {
        console.error("비밀번호 해시 갱신 실패:", errorLabel(e));
      }
    });
  }
  return ok;
}

/** 로그인한 사용자의 현재 비밀번호를 확인한다. 틀리면 message를, 여러 번 틀렸으면 기다릴 시간을 알린다 */
export async function verifyCurrentPassword(userId: string, password: string, message: string) {
  const attempt = await takeAttempt(currentPasswordRules(userId));
  if (attempt.limited !== null) throw new UserError(attempt.limited);
  const user = await db.user.findUniqueOrThrow({ where: { id: userId }, select: { id: true, passwordHash: true } });
  if (!(await checkPassword(user, password))) throw new UserError(message);
  attempt.refund();
}
