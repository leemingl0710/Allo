import { AuthForm } from "../auth-form";

export const metadata = { title: "로그인 · Allo" };

export default async function LoginPage({ searchParams }: { searchParams: Promise<{ withdrawn?: string }> }) {
  const { withdrawn } = await searchParams;
  return <AuthForm mode="login" notice={withdrawn ? "탈퇴가 완료되었습니다. 이용해 주셔서 감사합니다." : undefined} />;
}
