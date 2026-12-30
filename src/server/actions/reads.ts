"use server";

/** 클라이언트 폼에서 필요한 읽기 전용 조회 (모두 권한 검사) */
import { requireUser } from "@/auth";
import { db } from "@/lib/db";
import { requireItemAccess, requireProject } from "@/lib/authz";

export async function getProjectMembersForForm(projectId: string) {
  const user = await requireUser();
  await requireProject(user.id, projectId, "view");
  const rows = await db.projectMember.findMany({
    where: { projectId },
    select: { user: { select: { id: true, name: true } } },
    orderBy: { joinedAt: "asc" },
  });
  return rows.map((r) => r.user);
}

/** 일정 창을 열 때: 목록에 싣지 않은 설명. 일정이 없어졌으면 null */
export async function getEventDescription(eventId: string) {
  const user = await requireUser();
  const ev = await db.event.findUnique({ where: { id: eventId }, select: { description: true, projectId: true, ownerId: true } });
  if (!ev) return null;
  await requireItemAccess(user.id, ev, "view");
  return ev.description;
}

export async function getEventMemos(eventId: string) {
  const user = await requireUser();
  const ev = await db.event.findUnique({ where: { id: eventId }, select: { projectId: true, ownerId: true } });
  if (!ev) return [];
  await requireItemAccess(user.id, ev, "view");
  return db.memo.findMany({
    where: { eventId },
    select: { id: true, title: true, kind: true, updatedAt: true },
    orderBy: { updatedAt: "desc" },
  });
}

import { getCalendarEvents, getCompanyDaysBetween } from "@/server/queries";
import { isLeaveEnabled } from "@/lib/company";
import { getHolidaysBetween } from "@/lib/holidays";
import { appToday, fromDateOnly, toDateOnly } from "@/lib/dates";
import { canCancelLeave } from "@/lib/leave";
import { STATUSES } from "@/lib/validators";
import { z } from "zod";

const calendarQuery = z.object({
  start: z.coerce.date(),
  end: z.coerce.date(),
  projectIds: z.array(z.string()).optional(),
  statuses: z.array(z.enum(STATUSES)).optional(),
  scope: z.enum(["all", "personal", "project"]).optional(),
  personal: z.boolean().optional(),
  routines: z.boolean().optional(),
});

export async function fetchCalendarEvents(input: unknown) {
  const user = await requireUser();
  const q = calendarQuery.parse(input);
  if (q.end.getTime() - q.start.getTime() > 1000 * 86_400_000) throw new Error("범위가 너무 넓습니다.");
  const [occ, roles] = await Promise.all([
    getCalendarEvents(user.id, q),
    db.projectMember.findMany({ where: { userId: user.id }, select: { projectId: true, role: true } }),
  ]);
  const roleOf = new Map(roles.map((r) => [r.projectId, r.role]));
  return occ.map((o) => ({
    key: o.key,
    occurrenceStart: o.occurrenceStart.toISOString(),
    occurrenceEnd: o.occurrenceEnd.toISOString(),
    isRecurring: o.isRecurring,
    canEdit: o.projectId ? roleOf.get(o.projectId) !== "VIEWER" : o.ownerId === user.id,
    project: o.project,
    assignee: o.assignee,
    event: {
      id: o.id,
      title: o.title,
      description: o.description,
      start: o.start.toISOString(),
      end: o.end.toISOString(),
      allDay: o.allDay,
      status: o.status,
      rrule: o.rrule,
      remindMinutesBefore: o.remindMinutesBefore,
      projectId: o.projectId,
      assigneeId: o.assigneeId,
    },
  }));
}
export type CalendarItem = Awaited<ReturnType<typeof fetchCalendarEvents>>[number];

const DAY_MS = 86_400_000;
const nextDay = (d: string) => toDateOnly(new Date(Date.parse(`${d}T00:00:00Z`) + DAY_MS));

/** 달력 배경 일정: 법정 공휴일 · 대체공휴일(모두) + 내 회사 공유일(같은 회사 구성원만). 날짜는 [start, end) "YYYY-MM-DD" */
export async function fetchCalendarHolidays(input: unknown) {
  const user = await requireUser();
  const q = z.object({ start: z.coerce.date(), end: z.coerce.date() }).parse(input);
  if (q.end.getTime() - q.start.getTime() > 1000 * DAY_MS) throw new Error("범위가 너무 넓습니다.");
  // 달력 범위의 끝은 배타적인 0시이므로 1ms 앞 날짜까지가 범위
  const start = appToday(q.start);
  const end = nextDay(appToday(new Date(q.end.getTime() - 1)));
  const companyDays = user.companyId ? await getCompanyDaysBetween(user.companyId, start, end) : [];
  return [
    ...getHolidaysBetween(start, end).map((h) => ({
      key: `holiday:${h.date}:${h.name}`,
      kind: "HOLIDAY" as const,
      title: h.name,
      start: h.date,
      end: nextDay(h.date),
      description: "",
    })),
    ...companyDays.map((c) => ({
      key: `company:${c.id}`,
      kind: c.kind,
      title: c.title,
      start: c.startDate,
      end: nextDay(c.endDate),
      description: c.description,
    })),
  ];
}
export type CalendarHoliday = Awaited<ReturnType<typeof fetchCalendarHolidays>>[number];

/** 달력: 지금 범위(소속 회사, 개인 계정이면 개인)의 내 연차 사용 내역 (취소한 것 제외). 연차 기능이 꺼져 있으면 빈 목록. 날짜는 종일 일정처럼 [start, end) */
export async function fetchMyLeaves(input: unknown) {
  const user = await requireUser();
  const q = z.object({ start: z.coerce.date(), end: z.coerce.date() }).parse(input);
  if (q.end.getTime() - q.start.getTime() > 1000 * DAY_MS) throw new Error("범위가 너무 넓습니다.");
  const start = appToday(q.start);
  const end = nextDay(appToday(new Date(q.end.getTime() - 1)));
  if (!isLeaveEnabled(user)) return [];
  const today = appToday();
  const rows = await db.leaveUsage.findMany({
    where: { userId: user.id, companyId: user.companyId, archivedAt: null, status: "USED", startDate: { lt: fromDateOnly(end) }, endDate: { gte: fromDateOnly(start) } },
    orderBy: { startDate: "asc" },
  });
  return rows.map((r) => {
    const startDate = toDateOnly(r.startDate);
    const endDate = toDateOnly(r.endDate);
    return {
      id: r.id,
      unit: r.unit,
      days: r.days,
      startDate,
      endDate,
      end: nextDay(endDate),
      canCancel: canCancelLeave({ startDate, status: r.status }, today),
    };
  });
}
export type CalendarLeave = Awaited<ReturnType<typeof fetchMyLeaves>>[number];
