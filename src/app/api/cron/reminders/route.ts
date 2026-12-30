import { errorLabel } from "@/lib/error-label";
import { deleteUnknownPushSubscriptions } from "@/lib/push-endpoint";
import { runReminders } from "@/lib/reminders";

/**
 * 서버리스 배포(Vercel Cron 등)용: 워커 프로세스 대신 1분마다 이 주소를 호출.
 * Authorization: Bearer $CRON_SECRET 필요.
 */
export async function GET(req: Request) {
  const secret = process.env.CRON_SECRET;
  if (!secret || req.headers.get("authorization") !== `Bearer ${secret}`)
    return new Response("Unauthorized", { status: 401 });
  // 정리에 실패해도 알림은 보낸다
  await deleteUnknownPushSubscriptions().catch((e) => console.error("푸시 구독 정리 실패", errorLabel(e)));
  return Response.json(await runReminders());
}
