import { db } from "@/lib/db";
import { notify } from "@/lib/push";
import { occurrenceStartsBetween, TZ_OFFSET_MIN } from "@/lib/recurrence";
import { addDays, formatDateTime, startOfAppDay } from "@/lib/dates";

/** 워커가 잠깐 멈췄다 재개돼도 놓치지 않도록 지난 N분까지 확인 (dedupKey로 중복 방지) */
const LOOKBACK_MIN = 10;
const TODO_REMIND_HOUR = 9;

async function recipientsFor(item: { projectId: string | null; ownerId: string; assigneeId: string | null }) {
  if (item.assigneeId) return [item.assigneeId];
  if (!item.projectId) return [item.ownerId];
  const members = await db.projectMember.findMany({
    where: { projectId: item.projectId, role: { not: "VIEWER" } },
    select: { userId: true },
  });
  return members.map((m) => m.userId);
}

export async function runEventReminders(now = new Date()) {
  const events = await db.event.findMany({
    where: {
      remindMinutesBefore: { not: null },
      status: { not: "DONE" },
      OR: [{ rrule: { not: null }, start: { lte: addDays(now, 15) } }, { rrule: null, start: { gte: addDays(now, -1), lte: addDays(now, 15) } }],
    },
    include: { project: { select: { name: true } } },
  });
  let sent = 0;
  for (const ev of events) {
    const before = ev.remindMinutesBefore! * 60_000;
    // 알림 시각 = 회차 시작 - before 가 (now - LOOKBACK, now] 에 들어오는 회차
    const from = new Date(now.getTime() - LOOKBACK_MIN * 60_000 + before);
    const to = new Date(now.getTime() + before + 1);
    let starts: Date[];
    try {
      starts = occurrenceStartsBetween(ev, from, to);
    } catch (err) {
      // 깨진 규칙 하나 때문에 다른 일정 알림까지 멈추지 않게 한다
      console.error(`반복 규칙을 펼치지 못했습니다 (event ${ev.id})`, err);
      continue;
    }
    if (!starts.length) continue;
    const users = await recipientsFor(ev);
    for (const s of starts) {
      const when = ev.remindMinutesBefore === 0 ? "지금 시작" : `${formatDateTime(s)} 시작`;
      for (const userId of users) {
        const ok = await notify({
          userId,
          type: "EVENT_REMINDER",
          title: `⏰ ${ev.title}`,
          body: `${when}${ev.project ? ` · ${ev.project.name}` : ""}`,
          link: ev.projectId ? `/projects/${ev.projectId}?tab=board` : "/calendar",
          dedupKey: `event:${ev.id}:${s.toISOString()}:${userId}`,
        });
        if (ok) sent++;
      }
    }
  }
  return sent;
}

/**
 * 할 일 마감 알림 수신자.
 * 개인 할 일은 작성자. 프로젝트 할 일은 아직 멤버인 담당자 → 아직 멤버인 작성자 순이고,
 * 둘 다 나갔으면 일정 알림(recipientsFor)처럼 보기 전용이 아닌 멤버 전체에게 보낸다.
 */
function todoRecipients(t: {
  assigneeId: string | null;
  createdById: string;
  project: { members: { userId: string; role: string }[] } | null;
}) {
  if (!t.project) return [t.assigneeId ?? t.createdById];
  const members = t.project.members;
  const isMember = (userId: string) => members.some((m) => m.userId === userId);
  if (t.assigneeId && isMember(t.assigneeId)) return [t.assigneeId];
  if (isMember(t.createdById)) return [t.createdById];
  return members.filter((m) => m.role !== "VIEWER").map((m) => m.userId);
}

export async function runTodoReminders(now = new Date()) {
  const today = startOfAppDay(now);
  const remindAt = new Date(today.getTime() + TODO_REMIND_HOUR * 3_600_000);
  if (now < remindAt) return 0; // 매일 오전 9시 이후 한 번
  const todos = await db.todo.findMany({
    where: { done: false, dueDate: { gte: today, lt: addDays(today, 2) } },
    // 수신자 멤버십 확인용으로 프로젝트 멤버를 함께 조회 (할 일마다 따로 묻지 않게)
    include: { project: { select: { name: true, members: { select: { userId: true, role: true } } } } },
  });
  const dayKey = new Date(today.getTime() + TZ_OFFSET_MIN * 60_000).toISOString().slice(0, 10);
  let sent = 0;
  for (const t of todos) {
    const isToday = t.dueDate! < addDays(today, 1);
    const users = todoRecipients(t);
    for (const userId of users) {
      const ok = await notify({
        userId,
        type: "TODO_DUE",
        title: `${isToday ? "오늘" : "내일"} 마감: ${t.title}`,
        body: t.project?.name ?? "개인 할 일",
        link: t.projectId ? `/projects/${t.projectId}?tab=todos` : "/today",
        dedupKey: `todo:${t.id}:${dayKey}:${userId}`,
      });
      if (ok) sent++;
    }
  }
  return sent;
}

export async function runReminders(now = new Date()) {
  const [events, todos] = await Promise.all([runEventReminders(now), runTodoReminders(now)]);
  return { events, todos };
}
