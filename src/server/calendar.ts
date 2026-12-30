import "server-only";
import { z } from "zod";
import type { requireUser } from "@/auth";
import { db } from "@/lib/db";
import { getCalendarEvents, getCompanyDaysBetween } from "@/server/queries";
import { isLeaveEnabled } from "@/lib/company";
import { calendarDates, nextDay, type CalendarHoliday } from "@/lib/calendar";
import { appToday, fromDateOnly, toDateOnly } from "@/lib/dates";
import { canCancelLeave } from "@/lib/leave";
import { STATUSES } from "@/lib/validators";

const MAX_RANGE_MS = 1000 * 86_400_000;

const querySchema = z
  .object({
    start: z.coerce.date(),
    end: z.coerce.date(),
    scope: z.enum(["all", "personal", "project"]),
    projectIds: z.array(z.string()),
    statuses: z.array(z.enum(STATUSES)),
    routines: z.boolean(),
  })
  .refine((q) => q.end > q.start && q.end.getTime() - q.start.getTime() <= MAX_RANGE_MS);

/** GET /api/calendar의 조건을 읽는다 (만드는 쪽은 calendarSearchParams). 잘못된 값이면 null */
export function parseCalendarQuery(p: URLSearchParams) {
  const res = querySchema.safeParse({
    start: p.get("start") ?? undefined,
    end: p.get("end") ?? undefined,
    scope: p.get("scope") ?? "all",
    projectIds: p.getAll("project"),
    statuses: p.getAll("status"),
    routines: p.get("routines") !== "0",
  });
  return res.success ? res.data : null;
}

type User = Awaited<ReturnType<typeof requireUser>>;
type Query = NonNullable<ReturnType<typeof parseCalendarQuery>>;

/** 달력 한 화면에 필요한 것 모두: 볼 수 있는 일정 + 내 회사 공유일 + 내 연차. 법정 공휴일은 화면에서 계산한다 */
export async function getCalendarData(user: User, q: Query) {
  const range = calendarDates(q.start, q.end);
  // 공유일이나 연차를 읽지 못해도 일정은 보여 준다. 읽지 못한 것은 null로 보내 없는 것과 구분한다
  const orNull = (e: unknown) => {
    console.error(e);
    return null;
  };
  const [events, companyDays, leaves] = await Promise.all([
    calendarItems(user.id, q),
    companyHolidays(user.companyId, range).catch(orNull),
    myLeaves(user, range).catch(orNull),
  ]);
  return { events, companyDays, leaves };
}
export type CalendarData = Awaited<ReturnType<typeof getCalendarData>>;
export type CalendarItem = CalendarData["events"][number];
export type CalendarLeave = NonNullable<CalendarData["leaves"]>[number];

async function calendarItems(userId: string, q: Query) {
  const [occ, roles] = await Promise.all([
    getCalendarEvents(userId, q),
    db.projectMember.findMany({ where: { userId }, select: { projectId: true, role: true } }),
  ]);
  const roleOf = new Map(roles.map((r) => [r.projectId, r.role]));
  return occ.map((o) => ({
    key: o.key,
    occurrenceStart: o.occurrenceStart.toISOString(),
    occurrenceEnd: o.occurrenceEnd.toISOString(),
    isRecurring: o.isRecurring,
    canEdit: o.projectId ? roleOf.get(o.projectId) !== "VIEWER" : o.ownerId === userId,
    project: o.project,
    assignee: o.assignee,
    // 설명은 길어서 뺀다. 일정 창이 열 때 따로 읽는다
    event: {
      id: o.id,
      title: o.title,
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

/** 내 회사 공유일 (같은 회사 구성원만) */
async function companyHolidays(companyId: string | null, range: { start: string; end: string }): Promise<CalendarHoliday[]> {
  if (!companyId) return [];
  const days = await getCompanyDaysBetween(companyId, range.start, range.end);
  return days.map((c) => ({
    key: `company:${c.id}`,
    kind: c.kind,
    title: c.title,
    start: c.startDate,
    end: nextDay(c.endDate),
    description: c.description,
  }));
}

/** 지금 범위(소속 회사, 개인 계정이면 개인)의 내 연차 사용 내역 (취소한 것 제외). 연차 기능이 꺼져 있으면 빈 목록. 날짜는 종일 일정처럼 [start, end) */
async function myLeaves(user: User, range: { start: string; end: string }) {
  if (!isLeaveEnabled(user)) return [];
  const today = appToday();
  const rows = await db.leaveUsage.findMany({
    where: {
      userId: user.id,
      companyId: user.companyId,
      archivedAt: null,
      status: "USED",
      startDate: { lt: fromDateOnly(range.end) },
      endDate: { gte: fromDateOnly(range.start) },
    },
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
