import { requireUser } from "@/auth";
import { getNotifications } from "@/server/queries";
import { PageHeader } from "@/components/ui";
import { NotificationList } from "@/components/notifications/notification-list";

export const metadata = { title: "알림 · Allo" };

export default async function NotificationsPage() {
  const user = await requireUser();
  const { items, invites } = await getNotifications(user.id);
  return (
    <div className="stagger max-w-3xl space-y-5">
      <PageHeader title="알림" />
      <NotificationList
        items={items.map((n) => ({ ...n, readAt: n.readAt?.toISOString() ?? null, createdAt: n.createdAt.toISOString() }))}
        invites={invites}
      />
    </div>
  );
}
