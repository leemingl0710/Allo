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

import { getCalendarEvents } from "@/server/queries";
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
