import { runReminders } from "@/lib/reminders";

/**
 * 서버리스 배포(Vercel Cron 등)용: 워커 프로세스 대신 1분마다 이 주소를 호출.
 * Authorization: Bearer $CRON_SECRET 필요.
 */
export async function GET(req: Request) {
  const secret = process.env.CRON_SECRET;
  if (!secret || req.headers.get("authorization") !== `Bearer ${secret}`)
    return new Response("Unauthorized", { status: 401 });
  return Response.json(await runReminders());
}
