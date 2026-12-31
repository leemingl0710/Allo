"use server";

import { requireUser } from "@/auth";
import { db } from "@/lib/db";
import { ForbiddenError, requireItemAccess, requireProject } from "@/lib/authz";
import { occurrenceStartsBetween, sameRrule } from "@/lib/recurrence";
import { eventPeriodIssue, eventSchema, STATUSES } from "@/lib/validators";
import { run, UserError } from "../action-utils";
import { revalidateEvents, type RefreshOption } from "../revalidate";
import { z } from "zod";
import type { Prisma } from "@prisma/client";

/** 반복 일정 수 제한: 프로젝트 하나, 또는 한 사람의 개인 일정. 반복 일정은 달력과 알림이 매번 모두 읽어 펼친다 */
const MAX_RECURRING_EVENTS = 100;

/** 반복 일정을 하나 더 넣을 자리가 있는지. 동시에 넣어도 넘지 않게 저장할 트랜잭션 안에서 잠그고 센다 */
async function assertRecurringRoom(tx: Prisma.TransactionClient, projectId: string | null, ownerId: string) {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`recurring:${projectId ?? ownerId}`}))`;
  const count = await tx.event.count({ where: { rrule: { not: null }, ...(projectId ? { projectId } : { projectId: null, ownerId }) } });
  if (count >= MAX_RECURRING_EVENTS)
    throw new UserError(`반복 일정은 ${projectId ? "프로젝트마다" : "개인 일정에"} ${MAX_RECURRING_EVENTS}개까지 만들 수 있습니다. 쓰지 않는 반복 일정을 지운 뒤 다시 시도하세요.`);
}

async function assertAssignee(projectId: string | null, assigneeId: string | null) {
  if (!assigneeId) return;
  if (!projectId) throw new UserError("개인 일정에는 담당자를 지정할 수 없습니다.");
  const m = await db.projectMember.findUnique({ where: { projectId_userId: { projectId, userId: assigneeId } } });
  if (!m) throw new UserError("담당자는 프로젝트 멤버여야 합니다.");
}

async function loadEditable(userId: string, id: string) {
  const ev = await db.event.findUnique({ where: { id } });
  if (!ev) throw new UserError("일정을 찾을 수 없습니다.");
  await requireItemAccess(userId, ev, "editContent");
  return ev;
}

export async function createEvent(input: unknown, opts?: RefreshOption) {
  return run(async () => {
    const user = await requireUser();
    const data = eventSchema.parse(input);
    if (data.projectId) await requireProject(user.id, data.projectId, "editContent");
    await assertAssignee(data.projectId, data.assigneeId);
    const ev = await db.$transaction(async (tx) => {
      if (data.rrule) await assertRecurringRoom(tx, data.projectId, user.id);
      return tx.event.create({ data: { ...data, ownerId: user.id } });
    });
    revalidateEvents([data.projectId], opts);
    return { id: ev.id };
  });
}

export async function updateEvent(id: string, input: unknown, opts?: RefreshOption) {
  return run(async () => {
    const user = await requireUser();
    const ev = await loadEditable(user.id, id);
    const data = eventSchema.parse(input);
    // 다른 프로젝트로 옮길 때는 대상 프로젝트 권한도 필요
    if (data.projectId !== ev.projectId) {
      if (data.projectId) await requireProject(user.id, data.projectId, "editContent");
      else if (ev.ownerId !== user.id) throw new ForbiddenError("다른 사람의 일정을 개인 일정으로 옮길 수 없습니다.");
    }
    await assertAssignee(data.projectId, data.assigneeId);
    const projectChanged = data.projectId !== ev.projectId;
    await db.$transaction(async (tx) => {
      if (data.rrule && (!ev.rrule || projectChanged)) await assertRecurringRoom(tx, data.projectId, ev.ownerId);
      // 권한 확인·연결 해제 판단은 읽어 둔 프로젝트와 작성자 기준이므로, 그사이 다른 요청이 바꿨으면 저장하지 않는다
      const { count } = await tx.event.updateMany({
        where: { id, projectId: ev.projectId, ownerId: ev.ownerId },
        data: { ...data, exdates: data.rrule && sameRrule(data.rrule, ev.rrule) ? ev.exdates : [] },
      });
      if (count === 0) throw new UserError("일정이 그사이 변경되었습니다. 새로고침한 뒤 다시 시도하세요.");
      // 프로젝트가 바뀌면 연결된 할 일·메모는 원래 프로젝트에 남기고 일정 연결만 끊는다
      // (연결된 항목은 일정과 같은 프로젝트에 있어야 하고, 데이터를 다른 프로젝트로 옮기면 권한 문제가 생김)
      if (projectChanged) {
        await tx.todo.updateMany({ where: { eventId: id }, data: { eventId: null } });
        await tx.memo.updateMany({ where: { eventId: id }, data: { eventId: null } });
      }
    });
    revalidateEvents([ev.projectId, data.projectId], opts);
  });
}

export async function setEventStatus(id: string, status: string) {
  return run(async () => {
    const user = await requireUser();
    const ev = await loadEditable(user.id, id);
    await db.event.update({ where: { id }, data: { status: z.enum(STATUSES).parse(status) } });
    revalidateEvents([ev.projectId]);
  });
}

/** 달력에서 드래그로 이동 (단일 일정만) */
export async function moveEvent(id: string, start: string, end: string, opts?: RefreshOption) {
  return run(async () => {
    const user = await requireUser();
    const ev = await loadEditable(user.id, id);
    if (ev.rrule) throw new UserError("반복 일정은 드래그로 옮길 수 없습니다. 편집 창에서 수정하세요.");
    const s = new Date(start);
    const e = new Date(end);
    const issue = eventPeriodIssue({ start: s, end: e, rrule: null });
    if (issue) throw new UserError(issue);
    await db.event.update({ where: { id }, data: { start: s, end: e } });
    revalidateEvents([ev.projectId], opts);
  });
}

/** scope=occurrence 이면 반복 일정의 해당 회차만 제외 */
export async function deleteEvent(id: string, occurrenceStart?: string, opts?: RefreshOption) {
  return run(async () => {
    const user = await requireUser();
    const ev = await loadEditable(user.id, id);
    if (ev.rrule && occurrenceStart) {
      const d = new Date(occurrenceStart);
      if (isNaN(d.getTime())) throw new UserError("잘못된 시간입니다.");
      // 실제로 있는 회차만 제외한다 (이미 제외한 회차를 다시 지우면 그대로 둔다)
      if (occurrenceStartsBetween(ev, d, new Date(d.getTime() + 1)).length) await db.event.update({ where: { id }, data: { exdates: { push: d } } });
    } else {
      await db.event.delete({ where: { id } });
    }
    revalidateEvents([ev.projectId], opts);
  });
}
