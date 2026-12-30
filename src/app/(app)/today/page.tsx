import { Suspense } from "react";
import { AlertTriangle, CalendarClock, CheckSquare, Clock } from "lucide-react";
import { requireUser } from "@/auth";
import { getSidebarProjects, getTodayData } from "@/server/queries";
import { formatFullDate } from "@/lib/dates";
import { Card, PageHeader, Skeleton } from "@/components/ui";
import { SectionSkeleton } from "@/components/page-skeleton";
import { EventList, type EventListItem } from "@/components/event/event-list";
import { QuickAdd, TodoList, type TodoDTO } from "@/components/todo/todo-list";
import { toEventDTO } from "@/components/event/types";
import { LeaveCard } from "@/components/leave/leave-card";
import { getLeaveEnabled, getLeaveSummary, type LeaveSummary } from "@/server/leave";

export const metadata = { title: "오늘 · Allo" };

export default async function TodayPage() {
  const user = await requireUser();
  // 연차 현황은 지급 내역을 맞추느라 오래 걸리므로 기다리지 않고 따로 내려보낸다. 켜져 있는지만 먼저 확인한다
  const leaveEnabled = getLeaveEnabled(user.id);
  const leave = leaveEnabled.then((on) => (on ? getLeaveSummary(user.id) : null));
  leave.catch(() => {}); // 아래에서 먼저 실패하면 받는 곳이 없다. 실패는 LeaveSection에서 드러난다
  const [data, projects, leaveOn] = await Promise.all([getTodayData(user.id), getSidebarProjects(user.id), leaveEnabled]);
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
  // 보기 권한만 있는 프로젝트의 할 일은 체크·수정 버튼을 주지 않는다
  const todo = (t: (typeof data.overdue)[number]): TodoDTO => ({
    ...t,
    dueDate: t.dueDate?.toISOString() ?? null,
    canEdit: canEdit(t),
  });
  const total = data.overdue.length + data.dueToday.length;
  const stats = [
    { label: "오늘 일정", value: data.todayEvents.length },
    { label: "오늘 마감", value: data.dueToday.length },
    { label: "기한 지남", value: data.overdue.length, tone: data.overdue.length ? "text-red-600" : undefined },
    { label: "3일 내 마감", value: data.dueSoon.length + data.deadlineEvents.length },
  ];
  const groups = [
    { title: "기한 지남", todos: data.overdue, count: data.overdue.length, tone: "text-red-600" },
    { title: "오늘", todos: data.dueToday, count: data.dueToday.length },
    { title: "3일 내", todos: data.dueSoon, count: data.dueSoon.length },
    { title: "나중에 · 기한 없음", todos: data.later, count: data.laterCount, tone: "text-slate-500" },
  ].filter((g) => g.todos.length > 0);

  return (
    <div className="stagger space-y-4">
      <div className="mb-5">
        <PageHeader
          eyebrow={formatFullDate(new Date())}
          title={
            <>
              {user.name}님, 오늘 할 일 {total}건
              {data.todayEvents.length > 0 && ` · 일정 ${data.todayEvents.length}건`}
            </>
          }
        />
      </div>

      {/* 칸 사이 1px 틈으로 바탕색이 비쳐 구분선이 된다 */}
      <Card className="overflow-hidden">
        <dl className="grid grid-cols-2 gap-px bg-slate-200 sm:grid-cols-4">
          {stats.map((s) => (
            <div key={s.label} className="bg-white px-4 py-3.5 sm:px-5">
              <dt className="text-label text-slate-500">{s.label}</dt>
              <dd className={`mt-1 text-2xl font-semibold tabular-nums ${s.tone ?? (s.value ? "" : "text-slate-400")}`}>{s.value}</dd>
            </div>
          ))}
        </dl>
      </Card>

      {leaveOn && (
        <Suspense
          fallback={
            <SectionSkeleton>
              <Card className="flex items-center gap-4 px-4 py-3.5 sm:px-5">
                <Skeleton className="w-14" />
                <Skeleton className="w-36" />
              </Card>
            </SectionSkeleton>
          }
        >
          <LeaveSection leave={leave} isAdmin={user.isCompanyAdmin} />
        </Suspense>
      )}

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
        <Card className="p-4 sm:p-5 lg:col-span-2">
          <EventList
            items={todayItems}
            projects={projects}
            empty="오늘 일정이 없습니다."
            title={
              <>
                <CalendarClock size={16} className="text-slate-400" /> 오늘 일정
                <span className="text-xs font-normal text-slate-400 tabular-nums">{todayItems.length}</span>
              </>
            }
          />
          {deadlineItems.length > 0 && (
            <div className="mt-4 border-t border-slate-100 pt-4">
              <p className="mb-1 flex items-center gap-1.5 text-xs font-medium text-slate-500">
                <Clock size={13} /> 3일 안에 끝나는 일정
              </p>
              <EventList items={deadlineItems} projects={projects} mode="deadline" empty="" />
            </div>
          )}
        </Card>

        <Card className="p-4 sm:p-5">
          <h2 className="mb-2 flex min-h-8 items-center gap-2 text-sm font-semibold">
            <CheckSquare size={16} className="text-slate-400" /> 할 일
          </h2>
          {/* 할 일이 많아도 카드가 끝없이 늘지 않게 묶음 영역만 스크롤, 추가 줄은 항상 아래에 보임 */}
          <div className="max-h-[32rem] space-y-4 overflow-y-auto overscroll-contain pr-1">
            {groups.length === 0 && <p className="text-sm text-slate-400">남은 할 일이 없습니다.</p>}
            {groups.map((g) => (
              <section key={g.title}>
                <h3 className={`mb-1 flex items-center gap-1.5 text-xs font-medium ${g.tone ?? "text-slate-700"}`}>
                  {g.tone === "text-red-600" && <AlertTriangle size={13} />}
                  {g.title} <span className="font-normal text-slate-400 tabular-nums">{g.count}</span>
                </h3>
                <TodoList todos={g.todos.map(todo)} canEdit quickAdd={false} showProject hideFilter />
                {g.count > g.todos.length && (
                  <p className="mt-1 text-xs text-slate-400">마감이 먼 것과 오래된 것 {g.count - g.todos.length}개는 생략했습니다.</p>
                )}
              </section>
            ))}
          </div>
          {/* 목록 맨 아래에서 바로 추가. 날짜를 넣으면 위 묶음 중 하나로 들어간다 */}
          <div className="mt-2">
            <QuickAdd projectId={null} />
          </div>
        </Card>
      </div>
    </div>
  );
}

async function LeaveSection({ leave, isAdmin }: { leave: Promise<LeaveSummary | null>; isAdmin: boolean }) {
  const summary = await leave;
  return summary && <LeaveCard leave={summary} isAdmin={isAdmin} />;
}
