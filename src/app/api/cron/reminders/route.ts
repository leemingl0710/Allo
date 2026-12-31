import { createHash, timingSafeEqual } from "node:crypto";
import { errorLabel } from "@/lib/error-label";
import { deleteUnknownPushSubscriptions } from "@/lib/push-endpoint";
import { runReminders } from "@/lib/reminders";
import { deleteExpiredVerifications } from "@/lib/verification";

const sha256 = (s: string) => createHash("sha256").update(s).digest();
/** 길이가 같은 해시로 바꿔 일정한 시간에 비교한다 */
const sameSecret = (a: string, b: string) => timingSafeEqual(sha256(a), sha256(b));

/** 푸시를 보내는 데 최대 30초(PUSH_BATCH_TIMEOUT_MS)를 쓴다. 플랜 기본값이 더 짧아도 중간에 끊기지 않게 정해 둔다 */
export const maxDuration = 60;

/**
 * 서버리스 배포용: 워커 프로세스 대신 1분마다 이 주소를 호출 (scripts/supabase/reminders-cron.sql).
 * Authorization: Bearer $CRON_SECRET 필요.
 */
export async function GET(req: Request) {
  const secret = process.env.CRON_SECRET;
  if (!secret || !sameSecret(req.headers.get("authorization") ?? "", `Bearer ${secret}`))
    return new Response("Unauthorized", { status: 401 });
  // 정리에 실패해도 알림은 보낸다
  await Promise.all([
    deleteUnknownPushSubscriptions().catch((e) => console.error("푸시 구독 정리 실패", errorLabel(e))),
    deleteExpiredVerifications().catch((e) => console.error("만료된 인증 기록 정리 실패", errorLabel(e))),
  ]);
  return Response.json(await runReminders());
}
