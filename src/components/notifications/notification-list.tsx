"use client";

import clsx from "clsx";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { markAllNotificationsRead, markNotificationRead, deleteReadNotifications } from "@/server/actions/notifications";
import { respondInvite } from "@/server/actions/members";
import { Button, Card, ColorDot, Empty } from "@/components/ui";
import { handleResult } from "@/components/toast";
import { formatDateTime } from "@/lib/dates";
import { ROLE_LABEL, type Role } from "@/lib/permissions";

type N = { id: string; title: string; body: string; link: string | null; readAt: string | null; createdAt: string };
type Invite = { id: string; role: Role; project: { name: string; color: string }; inviter: { name: string } };

export function NotificationList({ items, invites }: { items: N[]; invites: Invite[] }) {
  const router = useRouter();
  const unread = items.filter((n) => !n.readAt).length;

  async function respond(id: string, accept: boolean) {
    const res = await respondInvite(id, accept);
    if (handleResult(res, accept ? "프로젝트에 참여했습니다." : "초대를 거절했습니다.") && res.ok && res.data?.projectId)
      router.push(`/projects/${res.data.projectId}`);
  }

  return (
    <div className="stagger space-y-4">
      {invites.length > 0 && (
        <Card className="p-4 sm:p-5">
          <h2 className="mb-3 text-sm font-semibold">받은 초대</h2>
          <ul className="space-y-2">
            {invites.map((i) => (
              <li key={i.id} className="flex flex-wrap items-center gap-2 text-sm">
                <ColorDot color={i.project.color} />
                <span className="flex-1 wrap-anywhere">
                  <b>{i.inviter.name}</b>님이 <b>{i.project.name}</b>에 {ROLE_LABEL[i.role]}(으)로 초대했습니다.
                </span>
                <Button size="sm" onClick={() => respond(i.id, true)}>수락</Button>
                <Button size="sm" variant="secondary" onClick={() => respond(i.id, false)}>거절</Button>
              </li>
            ))}
          </ul>
        </Card>
      )}

      <div className="flex gap-2">
        <Button variant="secondary" size="sm" disabled={!unread} onClick={async () => handleResult(await markAllNotificationsRead())}>
          모두 읽음
        </Button>
        <Button variant="ghost" size="sm" onClick={async () => handleResult(await deleteReadNotifications(), "읽은 알림을 지웠습니다.")}>
          읽은 알림 지우기
        </Button>
      </div>

      <Card className="overflow-hidden">
        {items.length === 0 ? (
          <Empty>알림이 없습니다.</Empty>
        ) : (
          <ul className="divide-y divide-slate-100">
            {items.map((n) => {
              const inner = (
                <>
                  <span className={clsx("mt-[7px] size-2 shrink-0 rounded-full bg-brand-500 transition duration-300", n.readAt && "scale-0 opacity-0")} />
                  <span className="min-w-0 flex-1 break-words">
                    <span className={clsx("block text-sm", !n.readAt && "font-medium")}>{n.title}</span>
                    {n.body && <span className="mt-0.5 block text-label text-slate-500">{n.body}</span>}
                    <span className="mt-1 block text-xs text-slate-400 tabular-nums">{formatDateTime(n.createdAt)}</span>
                  </span>
                </>
              );
              const cls = "flex w-full gap-3 px-4 py-3.5 text-left transition-colors hover:bg-slate-50 focus-visible:-outline-offset-2 sm:px-5";
              const read = () => !n.readAt && markNotificationRead(n.id);
              return (
                <li key={n.id}>
                  {n.link ? (
                    <Link href={n.link} prefetch={false} onClick={read} className={cls}>{inner}</Link>
                  ) : (
                    <button onClick={read} className={cls}>{inner}</button>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </Card>
    </div>
  );
}
