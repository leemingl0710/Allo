import { requireUser } from "@/auth";
import { getLinkableEvents, getMemoPage, getSidebarProjects } from "@/server/queries";
import { toMemoPage } from "@/server/dto";
import { parseMemoFilter } from "@/lib/memo-list";
import { PageHeader } from "@/components/ui";
import { MemoBoard } from "@/components/memo/memo-board";

export const metadata = { title: "메모 · Allo" };

export default async function MemosPage({
  searchParams,
}: {
  searchParams: Promise<{ q?: string; kind?: string; project?: string; link?: string }>;
}) {
  const filter = parseMemoFilter(await searchParams);
  const user = await requireUser();
  const [projects, events, memos] = await Promise.all([
    getSidebarProjects(user.id),
    getLinkableEvents(user.id),
    getMemoPage(user.id, filter),
  ]);
  return (
    <div className="space-y-5">
      <PageHeader title="메모" />
      <MemoBoard
        userId={user.id}
        page={toMemoPage(memos, user.id, new Map(projects.map((p) => [p.id, p.role])))}
        filter={filter}
        projects={projects}
        events={events}
      />
    </div>
  );
}
