import { Suspense, type ReactElement } from "react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { requireUser } from "@/auth";
import {
  getMemoPage,
  getProjectBoard,
  getProjectEventOptions,
  getProjectGantt,
  getProjectHeader,
  getProjectMembers,
  getProjectOverview,
  getProjectTodos,
  getSidebarProjects,
} from "@/server/queries";
import { toMemoPage } from "@/server/dto";
import { getRole } from "@/lib/authz";
import { parseDoneLimit } from "@/lib/done-limit";
import { parseMemoFilter } from "@/lib/memo-list";
import { can, type Role } from "@/lib/permissions";
import { STATUS_META, STATUS_ORDER } from "@/lib/constants";
import { dday, displayEnd, formatRange } from "@/lib/dates";
import { Card, ColorDot, Empty, PageHeader, ProgressBar } from "@/components/ui";
import { SectionSkeleton } from "@/components/page-skeleton";
import { Kanban } from "@/components/project/kanban";
import { Gantt } from "@/components/project/gantt";
import { MembersPanel } from "@/components/project/members-panel";
import { ProjectTabs } from "@/components/project/project-tabs";
import { ProjectHeaderActions } from "@/components/project/header-actions";
import { TodoList } from "@/components/todo/todo-list";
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

type TabKey = (typeof TABS)[number]["key"];

type SearchParams = { tab?: string; q?: string; kind?: string; done?: string };
type TabContext = { id: string; userId: string; role: Role; canEdit: boolean; doneLimit: number; sp: SearchParams };

/** 탭마다 필요한 것만 조회해서 그린다. 컴포넌트로 두면 제목 줄 조회가 끝난 뒤에야 시작하므로, 함수로 두고 함께 시작한다. */
const TAB_BODY: Record<TabKey, (c: TabContext) => Promise<ReactElement>> = {
  overview: overviewTab,
  board: boardTab,
  gantt: ganttTab,
  todos: todosTab,
  memos: memosTab,
  members: membersTab,
};

export default async function ProjectPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<SearchParams>;
}) {
  const [{ id }, sp] = await Promise.all([params, searchParams]);
  const user = await requireUser();
  const role = await getRole(user.id, id);
  if (!role) notFound();
  // 예전 '달력' 탭 링크는 간트차트로 보낸다
  const wanted = sp.tab === "calendar" ? "gantt" : sp.tab;
  const tab = TABS.find((t) => t.key === wanted)?.key ?? "overview";
  // 탭 본문은 제목 줄과 함께 조회를 시작하되 기다리지 않고, 다 되면 이어서 내려보낸다
  const body = TAB_BODY[tab]({ id, userId: user.id, role, canEdit: can(role, "editContent"), doneLimit: parseDoneLimit(sp.done), sp });
  body.catch(() => {}); // 제목 줄이 먼저 실패하면 받는 곳이 없다. 본문의 실패는 아래 Suspense 안에서 드러난다
  const project = await getProjectHeader(id);
  if (!project) notFound();

  return (
    <div className="space-y-5">
      <PageHeader
        title={
          <>
            <ColorDot color={project.color} className="mr-2.5 size-3 align-[1px]" />
            {project.name}
          </>
        }
        description={project.description}
        actions={
          <ProjectHeaderActions
            project={{ id: project.id, name: project.name, description: project.description, color: project.color }}
            canEditProject={can(role, "editProject")}
            canDelete={can(role, "deleteProject")}
          />
        }
      />

      <ProjectTabs projectId={id} tabs={TABS} current={tab} memberCount={project._count.members} />

      <Suspense key={tab} fallback={<SectionSkeleton />}>
        {body}
      </Suspense>
    </div>
  );
}

/** 할 일 목록에 넘길 값. 연결 일정 이름은 함께 읽는 일정 목록에서 찾는다 (연결 일정은 항상 같은 프로젝트에 있다). */
async function loadTodoList(id: string, doneLimit: number) {
  const [{ todos, openTotal, doneTotal }, events] = await Promise.all([getProjectTodos(id, doneLimit), getProjectEventOptions(id)]);
  const eventOf = new Map(events.map((e) => [e.id, e]));
  return {
    todos: todos.map((t) => ({ ...t, dueDate: t.dueDate?.toISOString() ?? null, event: (t.eventId && eventOf.get(t.eventId)) || null })),
    events,
    openTotal,
    doneTotal,
  };
}

async function overviewTab({ id, canEdit, doneLimit }: TabContext) {
  const [{ statusCount, eventTotal, upcoming, overdueCount }, { openTotal, ...todoList }] = await Promise.all([getProjectOverview(id), loadTodoList(id, doneLimit)]);
  const todoTotal = openTotal + todoList.doneTotal;
  const total = todoTotal + eventTotal;
  const progress = total ? Math.round(((todoList.doneTotal + statusCount.DONE) / total) * 100) : 0;
  return (
    <div className="stagger grid grid-cols-1 gap-4 lg:grid-cols-3">
      <Card className="p-4 sm:p-5 lg:col-span-2">
        <div className="mb-3 flex items-end justify-between">
          <h2 className="text-sm font-semibold">진행도</h2>
          <span className="text-2xl font-semibold leading-none tabular-nums">{progress}%</span>
        </div>
        <ProgressBar value={progress} />
        <p className="mt-3 text-xs text-slate-500 tabular-nums">
          할 일 {todoList.doneTotal}/{todoTotal} 완료 · 일정 {statusCount.DONE}/{eventTotal} 완료
        </p>
        <div className="mt-6">
          <h3 className="mb-3 text-xs font-medium text-slate-500">상태별 일정</h3>
          {eventTotal > 0 && (
            <div className="flex h-1.5 origin-left animate-grow-x gap-0.5 overflow-hidden rounded-full">
              {STATUS_ORDER.map((s) =>
                statusCount[s] ? (
                  <div key={s} style={{ width: `${(statusCount[s] / eventTotal) * 100}%`, background: STATUS_META[s].color }} title={STATUS_META[s].label} />
                ) : null,
              )}
            </div>
          )}
          <div className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-4">
            {STATUS_ORDER.map((s) => (
              <Link key={s} href={`/projects/${id}?tab=board`} prefetch={false} className="rounded-lg border border-slate-200 p-3 transition hover:border-slate-300 hover:bg-slate-50">
                <p className="flex items-center gap-1.5 whitespace-nowrap text-xs text-slate-500">
                  <ColorDot color={STATUS_META[s].color} /> {STATUS_META[s].label}
                </p>
                <p className="mt-1 text-xl font-semibold tabular-nums">{statusCount[s]}</p>
              </Link>
            ))}
          </div>
        </div>
      </Card>
      <Card className="p-4 sm:p-5">
        <h2 className="mb-3 text-sm font-semibold">다가오는 일정</h2>
        {overdueCount > 0 && (
          <p className="mb-2 rounded-lg bg-red-50 px-3 py-2 text-xs font-medium text-red-700">마감이 지난 미완료 일정 {overdueCount}건</p>
        )}
        {upcoming.length === 0 ? (
          <Empty>예정된 일정이 없습니다.</Empty>
        ) : (
          <ul className="space-y-3">
            {upcoming.map((e) => (
              <li key={e.id} className="border-l-2 pl-3 text-sm" style={{ borderColor: STATUS_META[e.status].color }}>
                <p className="break-words font-medium">{e.title}</p>
                <p className="mt-0.5 text-xs text-slate-500 tabular-nums">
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
          <Link href={`/projects/${id}?tab=todos`} prefetch={false} className="text-label font-medium text-brand-600 hover:underline">전체 보기</Link>
        </div>
        <TodoList {...todoList} projectId={id} canEdit={canEdit} scroll />
      </Card>
    </div>
  );
}

async function boardTab({ id, userId, canEdit, doneLimit }: TabContext) {
  const [{ events, doneTotal }, projects] = await Promise.all([getProjectBoard(id, doneLimit), getSidebarProjects(userId)]);
  return (
    <Kanban
      events={events.map((e) => ({ ...toEventDTO(e), assignee: e.assignee }))}
      doneTotal={doneTotal}
      projects={projects}
      projectId={id}
      canEdit={canEdit}
    />
  );
}

async function ganttTab({ id, userId, canEdit }: TabContext) {
  const [{ events, recurringCount }, projects] = await Promise.all([getProjectGantt(id), getSidebarProjects(userId)]);
  return (
    <Gantt
      events={events.map((e) => ({ ...toEventDTO(e), assignee: e.assignee }))}
      recurringCount={recurringCount}
      projects={projects}
      projectId={id}
      canEdit={canEdit}
    />
  );
}

async function todosTab({ id, canEdit, doneLimit }: TabContext) {
  const { todos, events, doneTotal } = await loadTodoList(id, doneLimit);
  return (
    <Card className="animate-fade-up p-4 sm:p-5">
      <TodoList todos={todos} doneTotal={doneTotal} projectId={id} canEdit={canEdit} events={events} />
    </Card>
  );
}

async function memosTab({ id, userId, role, canEdit, sp }: TabContext) {
  const filter = { ...parseMemoFilter({ q: sp.q, kind: sp.kind }), projectId: id };
  const [memos, projects, events] = await Promise.all([getMemoPage(userId, filter), getSidebarProjects(userId), getProjectEventOptions(id)]);
  return (
    <MemoBoard
      userId={userId}
      page={toMemoPage(memos, userId, new Map([[id, role]]))}
      filter={filter}
      projects={projects}
      events={events.map((e) => ({ ...e, projectId: id }))}
      fixedProjectId={id}
      canCreate={canEdit}
      showFilters={false}
    />
  );
}

async function membersTab({ id, userId, role }: TabContext) {
  const { members, invites } = await getProjectMembers(id, role);
  return (
    <MembersPanel
      projectId={id}
      myRole={role}
      myId={userId}
      members={members}
      invites={invites.map((i) => ({ ...i, createdAt: i.createdAt.toISOString() }))}
    />
  );
}
