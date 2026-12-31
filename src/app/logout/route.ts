import { redirect } from "next/navigation";
import { auth, isLiveSession, signOut } from "@/auth";
import { isJoinPath } from "@/lib/company";
import { db } from "@/lib/db";

/**
 * 끝난 세션을 정리하는 주소: DB에 사용자가 없거나(탈퇴, DB 교체 등) 다른 기기에서 끝낸 세션이면 지우고 로그인(또는 next의 초대 링크)으로 보낸다.
 * 쓸 수 있는 세션은 건드리지 않는다. 사용자가 누르는 로그아웃은 logoutAction이 처리한다.
 */
export async function GET(req: Request) {
  // 화면 안에서 이동하거나 서버 액션이 보낸 요청은 Next가 대신 따라가면서 쿠키를 지우는 응답을 브라우저에 전하지 않을 수 있다.
  // 화면 데이터가 아닌 빈 응답을 주면 브라우저가 이 주소를 직접 다시 연다
  if (req.headers.get("rsc")) return new Response(null, { headers: { "Cache-Control": "private, no-store" } });
  const next = new URL(req.url).searchParams.get("next") ?? "";
  const redirectTo = isJoinPath(next) ? next : "/login";
  const session = await auth();
  if (!session) redirect(redirectTo);
  const user = await db.user.findUnique({ where: { id: session.user.id }, select: { sessionVersion: true } });
  if (user && (await isLiveSession(session, user))) redirect("/today");
  await signOut({ redirectTo });
}
