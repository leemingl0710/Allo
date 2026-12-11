import { requireUser } from "@/auth";
import { db } from "@/lib/db";
import { accessibleProjectIds } from "@/lib/authz";
import { getSidebarProjects } from "@/server/queries";
import { Card } from "@/components/ui";
import { EventList } from "@/components/event/event-list";
import { toEventDTO } from "@/components/event/types";

export const metadata = { title: "루틴 · Allo" };

export default async function RoutinesPage() {
  const user = await requireUser();
  const [projects, projectIds] = await Promise.all([getSidebarProjects(user.id), accessibleProjectIds(user.id)]);
  const routines = await db.event.findMany({
    where: {
      rrule: { not: null },
      OR: [{ projectId: null, ownerId: user.id }, { projectId: { in: projectIds } }],
    },
    include: { project: { select: { id: true, name: true, color: true } } },
    orderBy: [{ projectId: "asc" }, { start: "asc" }],
  });
  const roleOf = new Map(projects.map((p) => [p.id, p.role]));
  const items = routines.map((r) => ({
    key: r.id,
    event: toEventDTO(r),
    project: r.project,
    canEdit: r.projectId ? roleOf.get(r.projectId) !== "VIEWER" : true,
  }));
  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-xl font-bold">루틴 · 정기 일정</h1>
        <p className="mt-1 text-sm text-slate-500">매일/매주/매월 반복되는 개인 루틴이나 팀 정기 회의를 등록하세요. 달력에 자동으로 표시됩니다.</p>
      </div>
      <Card className="p-4 sm:p-5">
        <EventList items={items} projects={projects} mode="routine" routine addLabel="루틴 추가" empty="등록된 루틴이 없습니다." />
      </Card>
    </div>
  );
}
