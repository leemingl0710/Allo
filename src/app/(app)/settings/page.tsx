import { requireUser } from "@/auth";
import { getOwnedSharedProjects } from "@/server/queries";
import { Card } from "@/components/ui";
import { PasswordForm, ProfileForm, WithdrawForm } from "@/components/settings/settings-forms";
import { PushToggle } from "@/components/notifications/push-toggle";

export const metadata = { title: "설정 · Allo" };

export default async function SettingsPage() {
  const user = await requireUser();
  const shared = await getOwnedSharedProjects(user.id);
  return (
    <div className="max-w-3xl space-y-4">
      <h1 className="text-xl font-bold">설정</h1>
      <Card className="p-5">
        <h2 className="mb-3 text-sm font-semibold">개인정보</h2>
        <ProfileForm user={user} />
      </Card>
      <Card className="p-5">
        <h2 className="mb-3 text-sm font-semibold">비밀번호</h2>
        <PasswordForm />
      </Card>
      <Card className="p-5">
        <h2 className="mb-3 text-sm font-semibold">브라우저 푸시 알림</h2>
        <PushToggle userId={user.id} />
        <p className="mt-1 text-xs text-slate-400">
          일정 알림은 일정마다 설정한 시각에, 할 일은 마감 전날과 당일 오전 9시에 알려 드립니다.
        </p>
      </Card>
      <WithdrawForm shared={shared} />
    </div>
  );
}
