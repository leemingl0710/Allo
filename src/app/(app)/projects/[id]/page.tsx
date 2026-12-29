import clsx from "clsx";
import Link from "next/link";
import { notFound } from "next/navigation";
import { requireUser } from "@/auth";
import { getMemos, getProjectDetail, getSidebarProjects } from "@/server/queries";
import { toMemoDTOs } from "@/server/dto";
import { can } from "@/lib/permissions";
import { STATUS_META, STATUS_ORDER } from "@/lib/constants";
import { dday, displayEnd, formatRange } from "@/lib/dates";
import { Card, ColorDot, Empty, ProgressBar } from "@/components/ui";
import { Kanban } from "@/components/project/kanban";
import { Gantt } from "@/components/project/gantt";
import { MembersPanel } from "@/components/project/members-panel";
import { ProjectHeaderActions } from "@/components/project/header-actions";
import { TodoList, type TodoDTO } from "@/components/todo/todo-list";
import { MemoBoard } from "@/components/memo/memo-board";
import { toEventDTO } from "@/components/event/types";

const TABS = [
  { key: "overview", label: "개요" },
  { key: "board", label: "일정 보드" },
  { key: "gantt", label: "간트차트" },
  { key: "todos", label: "할 일" },
  { key: "memos", label: "메모" },
  { key: "members", label: "멤버" },
] as const;

export default async function ProjectPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ tab?: string; q?: string; kind?: string }>;
}) {
  const [{ id }, sp] = await Promise.all([params, searchParams]);
  const user = await requireUser();
  const detail = await getProjectDetail(user.id, id);
  if (!detail) notFound();
  const { project, role, stats } = detail;
  // 예전 '달력' 탭 링크는 간트차트로 보낸다
  const wanted = sp.tab === "calendar" ? "gantt" : sp.tab;
  const tab = TABS.some((t) => t.key === wanted) ? wanted! : "overview";
  const canEdit = can(role, "editContent");
  const projects = await getSidebarProjects(user.id);

  const todos: TodoDTO[] = project.todos.map((t) => ({
    ...t,
    dueDate: t.dueDate?.toISOString() ?? null,
  }));
  const eventOpts = project.events.map((e) => ({ id: e.id, title: e.title, projectId: e.projectId }));
  const now = new Date();
  const upcoming = project.events.filter((e) => e.status !== "DONE" && !e.rrule && e.end >= now).slice(0, 5);
  const overdueEvents = project.events.filter((e) => e.status !== "DONE" && !e.rrule && e.end < now);

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-start gap-x-3 gap-y-2">
        <ColorDot color={project.color} className="mt-2 size-3.5" />
        <div className="min-w-0 flex-1">
          <h1 className="break-words text-lg font-bold sm:text-xl">{project.name}</h1>
          {project.description && <p className="mt-1 whitespace-pre-wrap break-words text-sm text-slate-500">{project.description}</p>}
        </div>
        <ProjectHeaderActions
          project={{ id: project.id, name: project.name, description: project.description, color: project.color }}
          canEditProject={can(role, "editProject")}
          canDelete={can(role, "deleteProject")}
        />
      </div>

      <nav className="-mx-4 flex gap-1 overflow-x-auto border-b border-slate-200 px-4 [scrollbar-width:none] sm:mx-0 sm:px-0">
        {TABS.map((t) => (
          <Link
            key={t.key}
            href={`/projects/${id}?tab=${t.key}`}
            className={clsx(
              "-mb-px whitespace-nowrap border-b-2 px-3 py-2 text-sm",
              tab === t.key ? "border-brand-600 font-medium text-brand-700" : "border-transparent text-slate-500 hover:text-slate-800",
            )}
          >
            {t.label}
            {t.key === "members" && <span className="ml-1 text-xs text-slate-400">{project.members.length}</span>}
          </Link>
        ))}
      </nav>

      {tab === "overview" && (
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
          <Card className="p-4 sm:p-5 lg:col-span-2">
            <div className="mb-2 flex items-end justify-between">
              <h2 className="text-sm font-semibold">진행도</h2>
              <span className="text-2xl font-bold text-brand-600">{stats.progress}%</span>
            </div>
            <ProgressBar value={stats.progress} />
            <p className="mt-2 text-xs text-slate-500">
              할 일 {stats.todoDone}/{stats.todoTotal} 완료 · 일정 {stats.statusCount.DONE}/{stats.eventTotal} 완료
            </p>
            <div className="mt-5">
              <h3 className="mb-2 text-xs font-semibold text-slate-500">상태별 일정</h3>
              {stats.eventTotal > 0 && (
                <div className="flex h-3 overflow-hidden rounded-full">
                  {STATUS_ORDER.map((s) =>
                    stats.statusCount[s] ? (
                      <div key={s} style={{ width: `${(stats.statusCount[s] / stats.eventTotal) * 100}%`, background: STATUS_META[s].color }} title={STATUS_META[s].label} />
                    ) : null,
                  )}
                </div>
              )}
              <div className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-4">
                {STATUS_ORDER.map((s) => (
                  <Link key={s} href={`/projects/${id}?tab=board`} className="rounded-lg bg-slate-50 p-3 hover:bg-slate-100">
                    <p className="flex items-center gap-1.5 whitespace-nowrap text-xs text-slate-500">
                      <ColorDot color={STATUS_META[s].color} /> {STATUS_META[s].label}
                    </p>
                    <p className="mt-1 text-xl font-semibold">{stats.statusCount[s]}</p>
                  </Link>
                ))}
              </div>
            </div>
          </Card>
          <Card className="p-4 sm:p-5">
            <h2 className="mb-3 text-sm font-semibold">다가오는 일정</h2>
            {overdueEvents.length > 0 && (
              <p className="mb-2 rounded-lg bg-red-50 px-3 py-2 text-xs text-red-700">마감이 지난 미완료 일정 {overdueEvents.length}건</p>
            )}
            {upcoming.length === 0 ? (
              <Empty>예정된 일정이 없습니다.</Empty>
            ) : (
              <ul className="space-y-2">
                {upcoming.map((e) => (
                  <li key={e.id} className="text-sm">
                    <p className="break-words font-medium">{e.title}</p>
                    <p className="text-xs text-slate-500">
                      {formatRange(e)} · 마감 {dday(displayEnd(e))} · {STATUS_META[e.status].label}
                    </p>
                  </li>
                ))}
              </ul>
            )}
          </Card>
          <Card className="p-4 sm:p-5 lg:col-span-3">
            <div className="mb-2 flex items-center justify-between">
              <h2 className="text-sm font-semibold">할 일</h2>
              <Link href={`/projects/${id}?tab=todos`} className="text-xs text-brand-600">전체 보기</Link>
            </div>
            <TodoList todos={todos} projectId={id} canEdit={canEdit} events={eventOpts} scroll />
          </Card>
        </div>
      )}

      {tab === "board" && (
        <Kanban
          events={project.events.map((e) => ({ ...toEventDTO(e), assignee: e.assignee }))}
          projects={projects}
          projectId={id}
          canEdit={canEdit}
        />
      )}

      {tab === "gantt" && (
        <Gantt
          events={project.events.map((e) => ({ ...toEventDTO(e), assignee: e.assignee }))}
          projects={projects}
          projectId={id}
          canEdit={canEdit}
        />
      )}

      {tab === "todos" && (
        <Card className="p-4 sm:p-5">
          <TodoList todos={todos} projectId={id} canEdit={canEdit} events={eventOpts} />
        </Card>
      )}

      {tab === "memos" && (
        <MemoBoard
          userId={user.id}
          memos={toMemoDTOs(
            await getMemos(user.id, { projectId: id, q: sp.q, kind: sp.kind as never }),
            user.id,
            new Map(projects.map((p) => [p.id, p.role])),
          )}
          projects={projects}
          events={eventOpts}
          fixedProjectId={id}
          canCreate={canEdit}
          showFilters={false}
        />
      )}

      {tab === "members" && (
        <MembersPanel
          projectId={id}
          myRole={role}
          myId={user.id}
          members={project.members}
          invites={project.invites.map((i) => ({ ...i, createdAt: i.createdAt.toISOString() }))}
        />
      )}
    </div>
  );
}
