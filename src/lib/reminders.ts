import type { Prisma } from "@prisma/client";
import { db } from "@/lib/db";
import { pushPending, saveNotifications, type NotifyInput } from "@/lib/push";
import { occurrenceStartsBetween, TZ_OFFSET_MIN } from "@/lib/recurrence";
import { addDays, formatDateTime, startOfAppDay } from "@/lib/dates";

/** 워커가 잠깐 멈췄다 재개돼도 놓치지 않도록 지난 N분까지 확인 (dedupKey로 중복 방지) */
const LOOKBACK_MIN = 10;
const TODO_REMIND_HOUR = 9;
/** ReminderRun에 할 일 알림의 처리 시각을 남기는 이름 */
const TODO_JOB = "todo";

/** 일정 알림을 저장하고 새로 만들어진 것을 돌려준다 (푸시는 runReminders가 저장을 모두 마친 뒤 보낸다) */
export async function saveEventReminders(now = new Date()) {
  const events = await db.event.findMany({
    where: {
      remindMinutesBefore: { not: null },
      status: { not: "DONE" },
      OR: [{ rrule: { not: null }, start: { lte: addDays(now, 15) } }, { rrule: null, start: { gte: addDays(now, -1), lte: addDays(now, 15) } }],
    },
    select: {
      id: true, title: true, start: true, end: true, rrule: true, exdates: true,
      remindMinutesBefore: true, projectId: true, ownerId: true, assigneeId: true,
    },
  });
  const due = events.flatMap((ev) => {
    const before = ev.remindMinutesBefore! * 60_000;
    // 알림 시각 = 회차 시작 - before 가 (now - LOOKBACK, now] 에 들어오는 회차
    const from = new Date(now.getTime() - LOOKBACK_MIN * 60_000 + before);
    const to = new Date(now.getTime() + before + 1);
    try {
      const starts = occurrenceStartsBetween(ev, from, to);
      return starts.length ? [{ ev, starts }] : [];
    } catch (err) {
      // 깨진 규칙 하나 때문에 다른 일정 알림까지 멈추지 않게 한다
      console.error(`반복 규칙을 펼치지 못했습니다 (event ${ev.id})`, err);
      return [];
    }
  });
  const projectIds = [...new Set(due.flatMap(({ ev }) => ev.projectId ?? []))];
  const projects = projectIds.length
    ? await db.project.findMany({
        where: { id: { in: projectIds } },
        select: { id: true, name: true, members: { where: { role: { not: "VIEWER" } }, select: { userId: true } } },
      })
    : [];
  const projectOf = new Map(projects.map((p) => [p.id, p]));
  const list: NotifyInput[] = [];
  for (const { ev, starts } of due) {
    const project = ev.projectId ? projectOf.get(ev.projectId) : undefined;
    if (ev.projectId && !project) continue; // 조회하는 사이에 지워진 프로젝트
    const users = ev.assigneeId ? [ev.assigneeId] : project ? project.members.map((m) => m.userId) : [ev.ownerId];
    for (const s of starts) {
      const when = ev.remindMinutesBefore === 0 ? "지금 시작" : `${formatDateTime(s)} 시작`;
      for (const userId of users)
        list.push({
          userId,
          type: "EVENT_REMINDER",
          title: `⏰ ${ev.title}`,
          body: `${when}${project ? ` · ${project.name}` : ""}`,
          link: ev.projectId ? `/projects/${ev.projectId}?tab=board` : "/calendar",
          dedupKey: `event:${ev.id}:${s.toISOString()}:${userId}`,
        });
    }
  }
  return saveNotifications(list);
}

/**
 * 할 일 마감 알림 수신자.
 * 개인 할 일은 작성자. 프로젝트 할 일은 아직 멤버인 담당자가 먼저다.
 * 담당자가 없으면, 떠난 멤버에게서 넘겨받은 할 일은 일정 알림처럼 보기 전용이 아닌 멤버 전체에게 보내고
 * (작성자 칸의 소유자는 직접 만든 사람이 아니다) 나머지는 아직 멤버인 작성자, 작성자도 나갔으면 역시 멤버 전체에게 보낸다.
 */
function todoRecipients(t: {
  assigneeId: string | null;
  createdById: string;
  handedOver: boolean;
  project: { members: { userId: string; role: string }[] } | null;
}) {
  if (!t.project) return [t.assigneeId ?? t.createdById];
  const members = t.project.members;
  const isMember = (userId: string) => members.some((m) => m.userId === userId);
  if (t.assigneeId && isMember(t.assigneeId)) return [t.assigneeId];
  if (!t.handedOver && isMember(t.createdById)) return [t.createdById];
  return members.filter((m) => m.role !== "VIEWER").map((m) => m.userId);
}

/**
 * 멤버십이나 역할이 바뀐 뒤 같은 트랜잭션에서 부른다. 받을 사람이 달라질 수 있는 오늘·내일 마감 할 일
 * (userId가 만들었거나, 떠난 멤버에게서 넘겨받았거나, 만든 사람이 이제 멤버가 아닌 것)을 고친 것으로 표시해 다음 알림 실행이 다시 보게 한다.
 */
export async function markDueTodosChanged(tx: Prisma.TransactionClient, projectId: string, userId: string) {
  const today = startOfAppDay();
  await tx.todo.updateMany({
    where: {
      projectId,
      done: false,
      dueDate: { gte: today, lt: addDays(today, 2) },
      OR: [{ createdById: userId }, { handedOver: true }, { createdBy: { memberships: { none: { projectId } } } }],
    },
    data: { updatedAt: new Date() },
  });
}

/**
 * 할 일 마감 알림을 저장하고 새로 만들어진 것을 돌려준다.
 * 오전 9시 이후 첫 실행에서 오늘·내일 마감을 모두 보고 처리 시각을 남긴다. 그 뒤로는 처리 시각 이후에
 * 새로 만들거나 고친 할 일만 보므로, 9시가 지나 추가된 할 일도 다음 실행에서 알린다.
 */
export async function saveTodoReminders(now = new Date()) {
  const today = startOfAppDay(now);
  const remindAt = new Date(today.getTime() + TODO_REMIND_HOUR * 3_600_000);
  if (now < remindAt) return []; // 매일 오전 9시 이후 한 번
  const last = await db.reminderRun.findUnique({ where: { job: TODO_JOB } });
  // 서버끼리 시계가 다르거나 저장이 늦게 끝난 할 일을 놓치지 않게 LOOKBACK만큼 겹쳐 본다 (dedupKey로 중복 방지)
  const changedSince =
    last && last.doneAt >= remindAt
      ? new Date(Math.min(last.doneAt.getTime(), now.getTime()) - LOOKBACK_MIN * 60_000)
      : undefined;
  const todos = await db.todo.findMany({
    where: { done: false, dueDate: { gte: today, lt: addDays(today, 2) }, updatedAt: { gte: changedSince } },
    // 수신자 멤버십 확인용으로 프로젝트 멤버를 함께 조회 (할 일마다 따로 묻지 않게)
    include: { project: { select: { name: true, members: { select: { userId: true, role: true } } } } },
  });
  const dayKey = new Date(today.getTime() + TZ_OFFSET_MIN * 60_000).toISOString().slice(0, 10);
  const list = todos.flatMap((t) => {
    const isToday = t.dueDate! < addDays(today, 1);
    return todoRecipients(t).map((userId) => ({
      userId,
      type: "TODO_DUE",
      title: `${isToday ? "오늘" : "내일"} 마감: ${t.title}`,
      body: t.project?.name ?? "개인 할 일",
      link: t.projectId ? `/projects/${t.projectId}?tab=todos` : "/today",
      dedupKey: `todo:${t.id}:${dayKey}:${userId}`,
    }));
  });
  const saved = await saveNotifications(list);
  // 저장이 끝난 뒤에만 남긴다. 중간에 실패하면 다음 실행이 같은 범위를 다시 본다
  await db.reminderRun
    .upsert({ where: { job: TODO_JOB }, create: { job: TODO_JOB, doneAt: now }, update: { doneAt: now } })
    // 기록에 실패해도 이미 저장한 알림의 푸시는 보내야 한다
    .catch((e) => console.error("할 일 알림 처리 기록 실패", e));
  return saved;
}

export async function runReminders(now = new Date()) {
  const results = await Promise.allSettled([saveEventReminders(now), saveTodoReminders(now)]);
  const [events, todos] = results.map((r) => (r.status === "fulfilled" ? r.value : []));
  await pushPending(); // 방금 저장한 것과 앞선 실행이 남긴 것을 함께 보낸다
  // 한쪽이 실패해도 저장된 쪽의 푸시는 보낸 뒤에 알린다
  const failed = results.find((r) => r.status === "rejected");
  if (failed) throw failed.reason;
  return { events: events.length, todos: todos.length };
}
