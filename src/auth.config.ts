import type { NextAuthConfig } from "next-auth";
import { sessionVersionOf } from "@/lib/signed-out";

/** 미들웨어(Edge)에서도 쓰는 설정: DB/비밀번호 해시 의존성 없음 */
export const authConfig = {
  pages: { signIn: "/login" },
  session: { strategy: "jwt" },
  providers: [],
  callbacks: {
    authorized({ auth, request }) {
      const path = request.nextUrl.pathname;
      const isAuthPage = path.startsWith("/login") || path.startsWith("/signup");
      // 초대 링크는 로그인하지 않아도 열린다 (회사 이름을 보여 주고 로그인·가입으로 안내)
      if (path.startsWith("/join/")) return true;
      if (isAuthPage) {
        if (auth?.user) return Response.redirect(new URL("/today", request.nextUrl));
        return true;
      }
      return !!auth?.user;
    },
    jwt({ token, user }) {
      if (user?.id) {
        token.uid = user.id;
        // 로그인마다 다른 세션 id. 로그아웃한 세션을 알아보는 데 쓴다 (src/lib/signed-out.ts)
        token.sid = crypto.randomUUID();
        // 로그인한 때의 User.sessionVersion. DB의 값이 올라가면 이 세션은 끝난다 (src/auth.ts)
        token.sv = user.sessionVersion;
      }
      return token;
    },
    session({ session, token }) {
      if (token.uid && session.user) {
        session.user.id = token.uid as string;
        session.user.sessionVersion = sessionVersionOf(token);
      }
      return session;
    },
  },
} satisfies NextAuthConfig;
