import NextAuth from "next-auth";
import { authConfig } from "./auth.config";

export default NextAuth(authConfig).auth;

export const config = {
  // API(auth 제외)·정적 파일·서비스워커는 통과.
  // api/calendar는 스스로 로그인을 확인한다. 여기를 거치면 응답이 세션 쿠키를 다시 심어, 로그아웃 직후 도착하면 세션이 되살아난다
  matcher: ["/((?!api/auth|api/cron|api/calendar|_next/static|_next/image|favicon.ico|sw.js|icon.svg).*)"],
};
