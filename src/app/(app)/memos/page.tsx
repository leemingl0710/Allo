import { requireUser } from "@/auth";
import { getLinkableEvents, getMemos, getSidebarProjects } from "@/server/queries";
import { toMemoDTOs } from "@/server/dto";
import { PageHeader } from "@/components/ui";
import { MemoBoard } from "@/components/memo/memo-board";

export const metadata = { title: "메모 · Allo" };

const KINDS = ["NOTE", "WORKLOG", "RETRO", "LINK"] as const;

export default async function MemosPage({
  searchParams,
}: {
  searchParams: Promise<{ q?: string; kind?: string; project?: string; link?: string }>;
}) {
  const sp = await searchParams;
  const user = await requireUser();
  const [projects, events, memos] = await Promise.all([
    getSidebarProjects(user.id),
    getLinkableEvents(user.id),
    getMemos(user.id, {
      q: sp.q?.trim() || undefined,
      kind: KINDS.find((k) => k === sp.kind),
      projectId: sp.project || undefined,
      link: sp.link === "standalone" || sp.link === "linked" ? sp.link : undefined,
    }),
  ]);
  return (
    <div className="space-y-5">
      <PageHeader title="메모" />
      <MemoBoard userId={user.id} memos={toMemoDTOs(memos, user.id, new Map(projects.map((p) => [p.id, p.role])))} projects={projects} events={events} />
    </div>
  );
}
