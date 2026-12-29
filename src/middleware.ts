import NextAuth from "next-auth";
import type { NextFetchEvent, NextMiddleware, NextRequest } from "next/server";
import { authConfig } from "./auth.config";
import { dropSessionRefresh, keepSessionRefresh } from "@/lib/session-cookie";

// auth는 미들웨어로 바로 쓸 수 있지만 타입 정의에는 그 호출 형태가 빠져 있다
const auth = NextAuth(authConfig).auth as unknown as NextMiddleware;

export default async function middleware(req: NextRequest, ev: NextFetchEvent) {
  const res = await auth(req, ev);
  if (res && !keepSessionRefresh(req.nextUrl.pathname, req.headers.get("accept"))) dropSessionRefresh(res.headers);
  return res;
}

export const config = {
  // API(auth 제외)·정적 파일·서비스워커는 통과
  matcher: ["/((?!api/auth|api/cron|_next/static|_next/image|favicon.ico|sw.js|icon.svg).*)"],
};
