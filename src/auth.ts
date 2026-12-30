import NextAuth from "next-auth";
import Credentials from "next-auth/providers/credentials";
import bcrypt from "bcryptjs";
import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";
import { authConfig } from "./auth.config";
import { db } from "@/lib/db";
import { sessionId, SIGNED_OUT_COOKIE, SIGNED_OUT_MAX_AGE } from "@/lib/signed-out";
import { loginSchema } from "@/lib/validators";

const nextAuth = NextAuth({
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

export const { handlers, auth, signIn } = nextAuth;

/** 로그아웃. 늦게 온 응답이 세션 쿠키를 되살려도 무효가 되도록 로그아웃한 세션을 적어 둔다 (src/lib/signed-out.ts) */
export async function signOut({ redirectTo }: { redirectTo: string }) {
  const h = await headers();
  const id = await sessionId(new Headers(h));
  if (id)
    (await cookies()).set(SIGNED_OUT_COOKIE, id, {
      path: "/",
      maxAge: SIGNED_OUT_MAX_AGE,
      httpOnly: true,
      sameSite: "lax",
      secure: h.get("x-forwarded-proto") === "https",
    });
  await nextAuth.signOut({ redirectTo });
}

/** 로그인한 사용자(DB에 실제로 존재)를 반환. 없으면 로그인 페이지로. */
export async function requireUser() {
  const session = await auth();
  const id = session?.user?.id;
  if (!id) redirect("/login");
  const user = await db.user.findUnique({
    where: { id },
    select: { id: true, email: true, name: true, isCompanyAdmin: true, companyId: true },
  });
  // 세션 쿠키는 있는데 사용자가 없으면 /login ↔ /today 무한 리다이렉트가 생기므로 세션부터 지운다
  if (!user) redirect("/logout");
  return user;
}
