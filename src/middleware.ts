import NextAuth from "next-auth";
import { NextResponse, type NextFetchEvent, type NextMiddleware, type NextRequest } from "next/server";
import { authConfig } from "./auth.config";
import { isSecureCookie, isSessionCookie, sessionId, SIGNED_OUT_COOKIE, signedOutIds } from "@/lib/signed-out";

// auth는 미들웨어로 바로 쓸 수 있지만 타입 정의에는 그 호출 형태가 빠져 있다
const auth = NextAuth(authConfig).auth as unknown as NextMiddleware;

export default async function middleware(req: NextRequest, ev: NextFetchEvent) {
  const signedOut = signedOutIds(req.cookies.get(SIGNED_OUT_COOKIE)?.value);
  // 로그아웃한 세션이 늦게 온 응답으로 되살아났으면 쿠키를 지우고 같은 주소를 다시 연다
  const id = signedOut.length > 0 ? await sessionId(req.headers) : null;
  if (id && signedOut.includes(id)) {
    const res = NextResponse.redirect(req.nextUrl, 307);
    for (const { name } of req.cookies.getAll())
      if (isSessionCookie(name))
        res.cookies.set(name, "", { path: "/", maxAge: 0, httpOnly: true, sameSite: "lax", secure: isSecureCookie(name) });
    return res;
  }
  return auth(req, ev);
}

export const config = {
  // API(auth 제외)·정적 파일·서비스워커는 통과.
  // api/calendar는 스스로 로그인을 확인한다. 여기를 거치면 응답이 세션 쿠키를 다시 심어, 로그아웃 직후 도착하면 세션이 되살아난다
  matcher: ["/((?!api/auth|api/cron|api/calendar|_next/static|_next/image|favicon.ico|sw.js|icon.svg).*)"],
};
