import { requireUser } from "@/auth";
import { getNotifications } from "@/server/queries";
import { NotificationList } from "@/components/notifications/notification-list";

export const metadata = { title: "알림 · Allo" };

export default async function NotificationsPage() {
  const user = await requireUser();
  const { items, invites } = await getNotifications(user.id);
  return (
    <div className="space-y-4">
      <h1 className="text-xl font-bold">알림</h1>
      <NotificationList
        items={items.map((n) => ({ ...n, readAt: n.readAt?.toISOString() ?? null, createdAt: n.createdAt.toISOString() }))}
        invites={invites}
      />
    </div>
  );
}
