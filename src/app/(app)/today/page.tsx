import { AlertTriangle, CalendarClock, CheckSquare, Clock } from "lucide-react";
import { requireUser } from "@/auth";
import { db } from "@/lib/db";
import { getSidebarProjects, getTodayData } from "@/server/queries";
import { formatFullDate } from "@/lib/dates";
import { Card } from "@/components/ui";
import { EventList, type EventListItem } from "@/components/event/event-list";
import { TodoList, type TodoDTO } from "@/components/todo/todo-list";
import { toEventDTO } from "@/components/event/types";

export const metadata = { title: "오늘 · Allo" };

export default async function TodayPage() {
  const user = await requireUser();
  const [data, projects, personalTodos] = await Promise.all([
    getTodayData(user.id),
    getSidebarProjects(user.id),
    db.todo.findMany({ where: { projectId: null, createdById: user.id, done: false, dueDate: null }, orderBy: { order: "asc" } }),
  ]);
  const roleOf = new Map(projects.map((p) => [p.id, p.role]));
  const canEdit = (e: { projectId: string | null }) => (e.projectId ? roleOf.get(e.projectId) !== "VIEWER" : true);

  const todayItems: EventListItem[] = data.todayEvents.map((o) => ({
    key: o.key,
    event: toEventDTO(o),
    occurrenceStart: o.occurrenceStart.toISOString(),
    occurrenceEnd: o.occurrenceEnd.toISOString(),
    project: o.project,
    canEdit: canEdit(o),
  }));
  const deadlineItems: EventListItem[] = data.deadlineEvents.map((e) => ({
    key: e.id,
    event: toEventDTO(e),
    project: e.project,
    canEdit: canEdit(e),
  }));
  const todo = (t: (typeof data.overdue)[number]): TodoDTO => ({ ...t, dueDate: t.dueDate?.toISOString() ?? null });
  const total = data.overdue.length + data.dueToday.length;

  return (
    <div className="space-y-5">
      <div>
        <p className="text-sm text-slate-500">{formatFullDate(new Date())}</p>
        <h1 className="text-lg font-bold sm:text-xl">
          {user.name}님, 오늘 할 일 {total}건
          {data.todayEvents.length > 0 && ` · 일정 ${data.todayEvents.length}건`}
        </h1>
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <Card className="p-4 sm:p-5">
          <EventList
            items={todayItems}
            projects={projects}
            empty="오늘 일정이 없습니다."
            addLabel="일정"
            title={
              <>
                <CalendarClock size={16} /> 오늘 일정
                <span className="text-xs font-normal text-slate-400">{todayItems.length}</span>
              </>
            }
          />
        </Card>

        <Section icon={<CheckSquare size={16} />} title="오늘 마감 할 일" count={data.dueToday.length}>
          <TodoList todos={data.dueToday.map(todo)} canEdit quickAdd={false} showProject />
        </Section>

        {data.overdue.length > 0 && (
          <Section icon={<AlertTriangle size={16} className="text-red-500" />} title="기한 지남" count={data.overdue.length} tone="red">
            <TodoList todos={data.overdue.map(todo)} canEdit quickAdd={false} showProject />
          </Section>
        )}

        <Section icon={<Clock size={16} />} title="3일 내 마감" count={data.dueSoon.length + data.deadlineEvents.length}>
          <TodoList todos={data.dueSoon.map(todo)} canEdit quickAdd={false} showProject />
          {deadlineItems.length > 0 && (
            <div className="mt-3 border-t border-slate-100 pt-3">
              <p className="mb-1 text-xs font-semibold text-slate-500">마감 임박 일정</p>
              <EventList items={deadlineItems} projects={projects} mode="deadline" empty="" />
            </div>
          )}
        </Section>

        <Section icon={<CheckSquare size={16} />} title="내 할 일 (기한 없음)">
          <TodoList todos={personalTodos.map((t) => ({ ...t, dueDate: null }))} canEdit />
        </Section>
      </div>
    </div>
  );
}

function Section({
  icon,
  title,
  count,
  tone,
  children,
}: {
  icon: React.ReactNode;
  title: string;
  count?: number;
  tone?: "red";
  children: React.ReactNode;
}) {
  return (
    <Card className={tone === "red" ? "border-red-200 p-4 sm:p-5" : "p-4 sm:p-5"}>
      <h2 className="mb-3 flex items-center gap-2 text-sm font-semibold">
        {icon} {title}
        {count !== undefined && <span className="text-xs font-normal text-slate-400">{count}</span>}
      </h2>
      {children}
    </Card>
  );
}
