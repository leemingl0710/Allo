import { AuthCard } from "../auth-card";
import { LoginForm } from "../auth-form";
import { MarkLeftDrafts } from "@/components/memo/draft-cleanup";
import { PushDetach } from "@/components/notifications/push-sync";
import { isJoinPath } from "@/lib/company";

export const metadata = { title: "로그인 · Allo" };

export default async function LoginPage({ searchParams }: { searchParams: Promise<{ withdrawn?: string; next?: string }> }) {
  const { withdrawn, next } = await searchParams;
  return (
    <AuthCard>
      <PushDetach />
      <MarkLeftDrafts />
      <LoginForm
        notice={withdrawn ? "탈퇴가 완료되었습니다. 이용해 주셔서 감사합니다." : next ? "로그인하면 초대받은 회사에 합류할 수 있습니다." : undefined}
        next={next && isJoinPath(next) ? next : undefined}
      />
    </AuthCard>
  );
}
