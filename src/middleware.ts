import NextAuth from "next-auth";
import { authConfig } from "./auth.config";

export default NextAuth(authConfig).auth;

export const config = {
  // API(auth 제외)·정적 파일·서비스워커는 통과
  matcher: ["/((?!api/auth|api/cron|_next/static|_next/image|favicon.ico|sw.js|icon.svg).*)"],
};
