import { cache } from "react";
import NextAuth from "next-auth";
import Credentials from "next-auth/providers/credentials";
import bcrypt from "bcryptjs";
import { redirect } from "next/navigation";
import { authConfig } from "./auth.config";
import { db } from "@/lib/db";
import { loginSchema } from "@/lib/validators";

export const { handlers, auth, signIn, signOut } = NextAuth({
  ...authConfig,
  providers: [
    Credentials({
      credentials: { login: {}, password: {} },
      async authorize(raw) {
        const parsed = loginSchema.safeParse(raw);
        if (!parsed.success) return null;
        // '@'가 있으면 이메일, 없으면 아이디로 찾는다
        const { login } = parsed.data;
        const user = await db.user.findUnique({ where: login.includes("@") ? { email: login } : { username: login } });
        if (!user) return null;
        const ok = await bcrypt.compare(parsed.data.password, user.passwordHash);
        if (!ok) return null;
        return { id: user.id, email: user.email, name: user.name };
      },
    }),
  ],
});

/** 로그인한 사용자(DB에 실제로 존재)를 반환. 없으면 로그인 페이지로. 같은 화면 요청 안에서는 한 번만 조회한다. */
export const requireUser = cache(async () => {
  const session = await auth();
  const id = session?.user?.id;
  if (!id) redirect("/login");
  // company를 user의 select에 넣으면 사용자를 읽은 뒤 회사를 차례로 읽는다. 모든 화면이 기다리는 조회라 나란히 보낸다
  const [user, company] = await Promise.all([
    db.user.findUnique({
      where: { id },
      select: { id: true, email: true, name: true, isCompanyAdmin: true, companyId: true, leaveEnabled: true },
    }),
    db.company.findFirst({ where: { members: { some: { id } } }, select: { leaveEnabled: true } }),
  ]);
  // 세션 쿠키는 있는데 사용자가 없으면 /login ↔ /today 무한 리다이렉트가 생기므로 세션부터 지운다
  if (!user) redirect("/logout");
  // 연차를 쓰는지는 isLeaveEnabled(user)로 확인한다 (leaveEnabled는 개인 계정일 때만 쓰는 값)
  return { ...user, company };
});
