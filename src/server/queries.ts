import "server-only";
import { cache } from "react";
import { db } from "@/lib/db";
import { accessibleProjectIds } from "@/lib/authz";
import { expandEvents } from "@/lib/recurrence";
import { addDays, fromDateOnly, startOfAppDay, toDateOnly } from "@/lib/dates";
import { afterMemoCursor, MEMO_PAGE_SIZE, memoOrder, splitMemoPage, type MemoCursor, type MemoFilter } from "@/lib/memo-list";
import { can, type Role } from "@/lib/permissions";
import type { EventStatus, Prisma } from "@prisma/client";

export const getSidebarProjects = cache(async (userId: string) => {
  const rows = await db.projectMember.findMany({
    where: { userId },
    select: {
      role: true,
      project: { select: { id: true, name: true, color: true, _count: { select: { members: true } } } },
    },
    orderBy: { project: { createdAt: "asc" } },
  });
  return rows.map((r) => ({ ...r.project, role: r.role, memberCount: r.project._count.members }));
});

export async function getUnreadCount(userId: string) {
  return db.notification.count({ where: { userId, readAt: null } });
}

const eventInclude = {
  project: { select: { id: true, name: true, color: true } },
  assignee: { select: { id: true, name: true } },
} satisfies Prisma.EventInclude;

export type CalendarFilter = {
  start: Date;
  end: Date;
  projectIds?: string[]; // 비어 있으면 전체
  statuses?: EventStatus[];
  scope?: "all" | "personal" | "project";
  personal?: boolean; // 개인 일정 포함 여부 (기본 true)
  routines?: boolean; // 반복 일정 포함 여부 (기본 true)
};

export async function getCalendarEvents(userId: string, f: CalendarFilter) {
  const scope: Prisma.EventWhereInput[] = [];
  if (f.scope !== "personal") {
    const accessible = await accessibleProjectIds(userId);
    const projectIds = f.scope !== "all" && f.projectIds?.length ? f.projectIds.filter((id) => accessible.includes(id)) : accessible;
    scope.push({ projectId: { in: projectIds } });
  }
  if (f.scope === "personal" || f.scope === "all" || (f.scope === undefined && f.personal !== false && !f.projectIds?.length)) {
    scope.push({ projectId: null, ownerId: userId });
  }
  const events = await db.event.findMany({
    where: {
      AND: [
        { OR: scope },
        f.statuses?.length ? { status: { in: f.statuses } } : {},
        f.routines === false ? { rrule: null } : {},
        // 반복 일정은 일단 모두 가져와서 펼친다 (시작이 범위 끝 이전인 것만)
        // end는 배타적(종일 일정은 다음날 0시)이므로 end == 범위 시작이면 제외. 길이 0 일정은 시작이 범위 안이면 포함
        {
          OR: [
            { rrule: { not: null }, start: { lt: f.end } },
            { rrule: null, start: { lt: f.end }, OR: [{ end: { gt: f.start } }, { start: { gte: f.start } }] },
          ],
        },
      ],
    },
    include: eventInclude,
  });
  return expandEvents(events, f.start, f.end);
}

/*
 * 프로젝트 화면: 탭마다 필요한 것만 읽는다.
 * 아래 함수는 권한을 확인하지 않는다. 반드시 getRole로 볼 권한을 확인한 뒤에 부른다.
 */

/** 모든 탭에 보이는 제목 줄과 멤버 수 */
export async function getProjectHeader(projectId: string) {
  return db.project.findUnique({
    where: { id: projectId },
    select: { id: true, name: true, description: true, color: true, _count: { select: { members: true } } },
  });
}

/** 개요 탭: 상태별 일정 수, 다가오는 일정 5건, 마감이 지난 미완료 일정 수 */
export async function getProjectOverview(projectId: string, now = new Date()) {
  const open: Prisma.EventWhereInput = { projectId, rrule: null, status: { not: "DONE" } };
  const [groups, upcoming, overdueCount] = await Promise.all([
    db.event.groupBy({ by: ["status"], where: { projectId }, _count: true }),
    db.event.findMany({
      where: { ...open, end: { gte: now } },
      select: { id: true, title: true, start: true, end: true, allDay: true, status: true },
      orderBy: [{ start: "asc" }, { id: "asc" }],
      take: 5,
    }),
    db.event.count({ where: { ...open, end: { lt: now } } }),
  ]);
  const statusCount: Record<EventStatus, number> = { TODO: 0, IN_PROGRESS: 0, QA: 0, DONE: 0 };
  for (const g of groups) statusCount[g.status] = g._count;
  return { statusCount, eventTotal: groups.reduce((n, g) => n + g._count, 0), upcoming, overdueCount };
}

// 설명(description)은 일정 창을 열 때 읽는다 (getEventDescription)
const projectEventSelect = {
  id: true,
  title: true,
  start: true,
  end: true,
  allDay: true,
  status: true,
  rrule: true,
  remindMinutesBefore: true,
  projectId: true,
  assigneeId: true,
  assignee: { select: { name: true } },
} satisfies Prisma.EventSelect;

/** 보드 탭: 진행 중인 일정 전체와 완료된 일정 최근 doneLimit건. 방금 완료로 옮긴 카드가 맨 위에 오게 수정한 순서로 자른다. */
export async function getProjectBoard(projectId: string, doneLimit: number) {
  const [open, done, doneTotal] = await Promise.all([
    db.event.findMany({ where: { projectId, status: { not: "DONE" } }, select: projectEventSelect, orderBy: [{ start: "asc" }, { id: "asc" }] }),
    db.event.findMany({ where: { projectId, status: "DONE" }, select: projectEventSelect, orderBy: [{ updatedAt: "desc" }, { id: "desc" }], take: doneLimit }),
    db.event.count({ where: { projectId, status: "DONE" } }),
  ]);
  return { events: [...open, ...done], doneTotal };
}

/** 간트 탭: 반복하지 않는 일정 전체와 반복 일정 수 */
export async function getProjectGantt(projectId: string) {
  const [events, recurringCount] = await Promise.all([
    db.event.findMany({ where: { projectId, rrule: null }, select: projectEventSelect, orderBy: [{ start: "asc" }, { id: "asc" }] }),
    db.event.count({ where: { projectId, rrule: { not: null } } }),
  ]);
  return { events, recurringCount };
}

/** 할 일·메모에 연결할 수 있는 이 프로젝트의 일정 */
export async function getProjectEventOptions(projectId: string) {
  return db.event.findMany({ where: { projectId }, select: { id: true, title: true }, orderBy: [{ start: "asc" }, { id: "asc" }] });
}

/** 할 일: 남은 것 전체와 완료된 것 최근 doneLimit건 */
export async function getProjectTodos(projectId: string, doneLimit: number) {
  const select = {
    id: true,
    title: true,
    done: true,
    dueDate: true,
    priority: true,
    projectId: true,
    eventId: true,
    assigneeId: true,
    assignee: { select: { id: true, name: true } },
  } satisfies Prisma.TodoSelect;
  const [open, done, doneTotal] = await Promise.all([
    db.todo.findMany({ where: { projectId, done: false }, select, orderBy: [{ order: "asc" }, { id: "asc" }] }),
    db.todo.findMany({ where: { projectId, done: true }, select, orderBy: [{ doneAt: { sort: "desc", nulls: "last" } }, { id: "desc" }], take: doneLimit }),
    db.todo.count({ where: { projectId, done: true } }),
  ]);
  return { todos: [...open, ...done], openTotal: open.length, doneTotal };
}

/** 멤버 탭. 대기 중인 초대는 멤버를 관리할 수 있는 역할에게만 준다 (받은 사람이 수락하기 전이라 입력한 이메일만) */
export async function getProjectMembers(projectId: string, role: Role) {
  const [members, invites] = await Promise.all([
    db.projectMember.findMany({
      where: { projectId },
      select: { role: true, user: { select: { id: true, name: true, email: true } } },
      orderBy: { joinedAt: "asc" },
    }),
    can(role, "manageMembers")
      ? db.projectInvite.findMany({
          where: { projectId, status: "PENDING" },
          select: { id: true, role: true, createdAt: true, email: true },
          orderBy: { createdAt: "desc" },
        })
      : [],
  ]);
  return { members, invites };
}

/** 메모 목록 한 페이지. cursor를 주면 그다음부터 읽는다. 더 있으면 next에 이어 읽을 자리를 준다. */
export async function getMemoPage(userId: string, opts: MemoFilter, page: { cursor?: MemoCursor; take?: number } = {}) {
  const take = page.take ?? MEMO_PAGE_SIZE;
  const projectIds = await accessibleProjectIds(userId);
  const and: Prisma.MemoWhereInput[] = [
    { OR: [{ projectId: null, ownerId: userId }, { projectId: { in: projectIds } }] },
  ];
  if (opts.q) {
    and.push({
      OR: [
        { title: { contains: opts.q, mode: "insensitive" } },
        { content: { contains: opts.q, mode: "insensitive" } },
      ],
    });
  }
  if (opts.kind) and.push({ kind: opts.kind });
  if (opts.projectId) and.push({ projectId: opts.projectId });
  if (opts.link === "standalone") and.push({ projectId: null, eventId: null });
  if (opts.link === "linked") and.push({ OR: [{ projectId: { not: null } }, { eventId: { not: null } }] });
  if (page.cursor) and.push(afterMemoCursor(page.cursor));
  const rows = await db.memo.findMany({
    where: { AND: and },
    select: {
      id: true,
      title: true,
      content: true,
      kind: true,
      pinned: true,
      updatedAt: true,
      ownerId: true,
      projectId: true,
      project: { select: { name: true, color: true } },
      event: { select: { title: true } },
    },
    orderBy: memoOrder,
    take: take + 1,
  });
  return splitMemoPage(rows, take);
}

/** 메모/Todo 폼에서 연결할 일정 목록 */
export async function getLinkableEvents(userId: string) {
  const projectIds = await accessibleProjectIds(userId);
  return db.event.findMany({
    where: { OR: [{ projectId: null, ownerId: userId }, { projectId: { in: projectIds } }] },
    select: { id: true, title: true, projectId: true, start: true },
    orderBy: { start: "desc" },
    take: 300,
  });
}

/** 오늘 할 일 / 마감 임박 */
export async function getTodayData(userId: string, now = new Date()) {
  const today = startOfAppDay(now);
  const tomorrow = addDays(today, 1);
  const soonEnd = addDays(today, 4); // 오늘 포함 3일 뒤까지
  const projectIds = await accessibleProjectIds(userId);
  const todoScope: Prisma.TodoWhereInput = {
    OR: [{ projectId: null, createdById: userId }, { projectId: { in: projectIds } }],
  };
  // 공유 프로젝트에서는 나에게 배정됐거나 미배정인 것만
  const mine: Prisma.TodoWhereInput = { OR: [{ projectId: null }, { assigneeId: userId }, { assigneeId: null }] };

  // 3일 뒤보다 먼 마감, 그리고 기한 없는 개인 할 일: 예전에는 홈 어디에도 안 보이던 것들
  const laterDatedWhere: Prisma.TodoWhereInput = { AND: [todoScope, mine, { done: false, dueDate: { gte: soonEnd } }] };
  const undatedWhere: Prisma.TodoWhereInput = { projectId: null, createdById: userId, done: false, dueDate: null };
  const LATER_LIMIT = 20;
  const [todos, laterDated, recentLater, undated, laterCount, todayEvents, deadlineEvents] = await Promise.all([
    db.todo.findMany({
      where: { AND: [todoScope, mine, { done: false, dueDate: { lt: soonEnd } }] },
      include: { project: { select: { id: true, name: true, color: true } } },
      orderBy: [{ dueDate: "asc" }, { priority: "desc" }],
    }),
    db.todo.findMany({
      where: laterDatedWhere,
      include: { project: { select: { id: true, name: true, color: true } } },
      orderBy: [{ dueDate: "asc" }, { priority: "desc" }],
      take: LATER_LIMIT,
    }),
    // 마감이 먼 할 일을 방금 추가했어도 목록에서 잘리지 않게 최근 하루 안에 만든 것을 함께 가져온다
    db.todo.findMany({
      where: { AND: [laterDatedWhere, { createdAt: { gte: new Date(now.getTime() - 86_400_000) } }] },
      include: { project: { select: { id: true, name: true, color: true } } },
      orderBy: { createdAt: "desc" },
      take: 5,
    }),
    // 기한 없는 할 일은 최근 것부터: 방금 추가한 것이 잘리지 않게
    db.todo.findMany({
      where: undatedWhere,
      include: { project: { select: { id: true, name: true, color: true } } },
      orderBy: { createdAt: "desc" },
      take: LATER_LIMIT,
    }),
    db.todo.count({ where: { OR: [laterDatedWhere, undatedWhere] } }),
    getCalendarEvents(userId, { start: today, end: tomorrow }),
    db.event.findMany({
      where: {
        AND: [
          { OR: [{ projectId: null, ownerId: userId }, { projectId: { in: projectIds } }] },
          { rrule: null, status: { not: "DONE" } },
          // 마감 시각(displayEnd)이 [내일 0시, soonEnd) 안인 것. 종일 일정의 end는 다음날 0시(배타)라서 한 칸 밀어 비교한다
          {
            OR: [
              { allDay: false, end: { gte: tomorrow, lt: soonEnd } },
              { allDay: true, end: { gt: tomorrow, lte: soonEnd } },
            ],
          },
        ],
      },
      include: eventInclude,
      orderBy: { end: "asc" },
    }),
  ]);

  return {
    overdue: todos.filter((t) => t.dueDate! < today),
    dueToday: todos.filter((t) => t.dueDate! >= today && t.dueDate! < tomorrow),
    dueSoon: todos.filter((t) => t.dueDate! >= tomorrow),
    later: [
      ...[...laterDated, ...recentLater.filter((r) => !laterDated.some((t) => t.id === r.id))].sort(
        (a, b) => a.dueDate!.getTime() - b.dueDate!.getTime(),
      ),
      ...undated,
    ],
    laterCount,
    todayEvents,
    deadlineEvents,
  };
}

export async function getNotifications(userId: string) {
  const [items, invites] = await Promise.all([
    db.notification.findMany({ where: { userId }, orderBy: { createdAt: "desc" }, take: 100 }),
    db.projectInvite.findMany({
      where: { inviteeId: userId, status: "PENDING" },
      include: { project: { select: { name: true, color: true } }, inviter: { select: { name: true } } },
      orderBy: { createdAt: "desc" },
    }),
  ]);
  return { items, invites };
}

/** 탈퇴 전, 다른 멤버가 있는 내 소유 프로젝트 목록 */
export async function getOwnedSharedProjects(userId: string, client: Prisma.TransactionClient = db) {
  return client.project.findMany({
    where: { ownerId: userId, members: { some: { userId: { not: userId } } } },
    select: {
      id: true,
      name: true,
      members: {
        where: { userId: { not: userId } },
        select: { role: true, user: { select: { id: true, name: true, email: true } } },
        orderBy: { joinedAt: "asc" },
      },
    },
  });
}

/** [start, end) 날짜 범위와 겹치는 그 회사의 공유일 ("YYYY-MM-DD") */
export async function getCompanyDaysBetween(companyId: string, start: string, end: string) {
  const rows = await db.companyDay.findMany({
    where: { companyId, startDate: { lt: fromDateOnly(end) }, endDate: { gte: fromDateOnly(start) } },
    orderBy: [{ startDate: "asc" }, { createdAt: "asc" }],
  });
  return rows.map((r) => ({ ...r, startDate: toDateOnly(r.startDate), endDate: toDateOnly(r.endDate) }));
}

/** 설정 화면의 회사 관리 영역: 그 회사의 구성원 · 공유일 · 초대 (관리자만) */
export async function getCompanyAdminData(companyId: string, today: string) {
  const [members, days] = await Promise.all([
    db.user.findMany({
      where: { companyId },
      select: { id: true, name: true, email: true, hireDate: true, isCompanyAdmin: true },
      orderBy: [{ name: "asc" }, { createdAt: "asc" }],
    }),
    // 지난 공유일은 최근 90일 것만 보여 준다
    getCompanyDaysBetween(companyId, toDateOnly(addDays(fromDateOnly(today), -90)), "9999-12-31"),
  ]);
  return { members: members.map((m) => ({ ...m, hireDate: m.hireDate ? toDateOnly(m.hireDate) : null })), days };
}
