import { requireUser } from "@/auth";
import { getCalendarData, parseCalendarQuery } from "@/server/calendar";

/**
 * 달력 읽기. 서버 액션은 한 번에 하나씩만 보내지므로, 다른 요청을 기다리지 않게 GET으로 둔다.
 * 미들웨어를 거치지 않으므로(응답이 세션 쿠키를 다시 심지 않는다) 로그인 확인은 여기서 한다.
 * 로그인하지 않았으면 requireUser가 /login으로 보낸다. 볼 수 있는 범위는 getCalendarData가 사용자 기준으로 거른다.
 */
export async function GET(req: Request) {
  const user = await requireUser();
  const query = parseCalendarQuery(new URL(req.url).searchParams);
  if (!query) return Response.json({ error: "조회 조건이 올바르지 않습니다." }, { status: 400 });
  return Response.json(await getCalendarData(user, query), { headers: { "Cache-Control": "private, no-store" } });
}
