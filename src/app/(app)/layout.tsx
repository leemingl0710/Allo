import { Suspense } from "react";
import { requireUser } from "@/auth";
import { WelcomeNotice } from "@/components/welcome-notice";
import { getSidebarProjects, getUnreadCount } from "@/server/queries";
import { Sidebar } from "@/components/layout/sidebar";
import { SearchBox } from "@/components/layout/search-box";
import { HeaderActions } from "@/components/layout/header-actions";
import { ClaimDrafts } from "@/components/memo/draft-cleanup";
import { PushSync } from "@/components/notifications/push-sync";

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const user = await requireUser();
  const [projects, unread] = await Promise.all([getSidebarProjects(user.id), getUnreadCount(user.id)]);
  return (
    <div className="flex h-full">
      <Sidebar projects={projects} />
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="flex h-14 shrink-0 items-center gap-3 border-b border-slate-200 bg-white px-4 pl-14 md:px-6">
          <SearchBox />
          <HeaderActions user={{ id: user.id, name: user.name, email: user.email }} unread={unread} projects={projects} />
        </header>
        <main className="min-h-0 flex-1 overflow-y-auto">
          <div className="mx-auto max-w-6xl px-4 py-5 md:px-6 md:py-6">{children}</div>
        </main>
      </div>
      <PushSync userId={user.id} />
      <ClaimDrafts userId={user.id} />
      <Suspense>
        <WelcomeNotice name={user.name} />
      </Suspense>
    </div>
  );
}
