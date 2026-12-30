import "server-only";
import { cache } from "react";
import { db } from "@/lib/db";
import { accessibleProjectIds, getRole } from "@/lib/authz";
import { expandEvents } from "@/lib/recurrence";
import { addDays, fromDateOnly, startOfAppDay, toDateOnly } from "@/lib/dates";
import { afterMemoCursor, MEMO_PAGE_SIZE, memoOrder, splitMemoPage, type MemoCursor, type MemoFilter } from "@/lib/memo-list";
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

export async function getProjectDetail(userId: string, projectId: string) {
  const role = await getRole(userId, projectId);
  if (!role) return null;
  // include로 묶으면 Prisma가 하나씩 차례로 조회하므로, 권한을 확인한 뒤 나란히 보낸다
  const [base, members, invites, events, todos] = await Promise.all([
    db.project.findUnique({ where: { id: projectId } }),
    db.projectMember.findMany({
      where: { projectId },
      include: { user: { select: { id: true, name: true, email: true } } },
      orderBy: { joinedAt: "asc" },
    }),
    db.projectInvite.findMany({
      where: { projectId, status: "PENDING" },
      include: { invitee: { select: { name: true, email: true } } },
      orderBy: { createdAt: "desc" },
    }),
    db.event.findMany({ where: { projectId }, include: eventInclude, orderBy: { start: "asc" } }),
    db.todo.findMany({
      where: { projectId },
      include: { assignee: { select: { id: true, name: true } }, event: { select: { id: true, title: true } } },
      orderBy: [{ done: "asc" }, { order: "asc" }],
    }),
  ]);
  if (!base) return null;
  const project = { ...base, members, invites, events, todos };
  const todoDone = project.todos.filter((t) => t.done).length;
  const statusCount = { TODO: 0, IN_PROGRESS: 0, QA: 0, DONE: 0 } as Record<EventStatus, number>;
  for (const e of project.events) statusCount[e.status]++;
  const eventsDone = statusCount.DONE;
  const totalItems = project.todos.length + project.events.length;
  const progress = totalItems ? Math.round(((todoDone + eventsDone) / totalItems) * 100) : 0;
  return {
    project,
    role,
    stats: {
      progress,
      todoDone,
      todoTotal: project.todos.length,
      statusCount,
      eventTotal: project.events.length,
    },
  };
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
export async function getOwnedSharedProjects(userId: string) {
  return db.project.findMany({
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
