import type { NextAuthConfig } from "next-auth";

/** 미들웨어(Edge)에서도 쓰는 설정: DB/bcrypt 의존성 없음 */
export const authConfig = {
  pages: { signIn: "/login" },
  session: { strategy: "jwt" },
  providers: [],
  callbacks: {
    authorized({ auth, request }) {
      const path = request.nextUrl.pathname;
      const isAuthPage = path.startsWith("/login") || path.startsWith("/signup");
      if (isAuthPage) {
        if (auth?.user) return Response.redirect(new URL("/today", request.nextUrl));
        return true;
      }
      return !!auth?.user;
    },
    jwt({ token, user }) {
      if (user?.id) token.uid = user.id;
      return token;
    },
    session({ session, token }) {
      if (token.uid && session.user) session.user.id = token.uid as string;
      return session;
    },
  },
} satisfies NextAuthConfig;
