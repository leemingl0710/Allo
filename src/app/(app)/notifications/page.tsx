import { requireUser } from "@/auth";
import { getNotifications } from "@/server/queries";
import { Card } from "@/components/ui";
import { NotificationList } from "@/components/notifications/notification-list";
import { PushToggle } from "@/components/notifications/push-toggle";

export const metadata = { title: "알림 · Allo" };

export default async function NotificationsPage() {
  const user = await requireUser();
  const { items, invites } = await getNotifications(user.id);
  return (
    <div className="space-y-4">
      <h1 className="text-xl font-bold">알림</h1>
      <Card className="p-4">
        <PushToggle />
        <p className="mt-1 text-xs text-slate-400">
          일정 알림은 일정마다 설정한 시각에, 할 일은 마감 전날과 당일 오전 9시에 알려 드립니다.
        </p>
      </Card>
      <NotificationList
        items={items.map((n) => ({ ...n, readAt: n.readAt?.toISOString() ?? null, createdAt: n.createdAt.toISOString() }))}
        invites={invites}
      />
    </div>
  );
}
