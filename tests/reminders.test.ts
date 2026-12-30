import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

type Row = Record<string, unknown>;
type Sub = { id: string; userId: string; endpoint: string; p256dh: string; auth: string };

/** dedupKey unique 제약만 흉내 내는 메모리 DB */
const mem = vi.hoisted(() => ({
  notifications: [] as Row[],
  events: [] as Row[],
  todos: [] as Row[],
  projects: [] as Row[],
  subs: [] as Sub[],
  run: null as { job: string; doneAt: Date } | null,
  todoQueries: [] as { updatedAt: { gte?: Date } }[],
  calls: [] as string[],
  failSave: false,
}));

vi.mock("@/lib/db", () => {
  const tick = () => new Promise((r) => setTimeout(r, 1));
  return {
    db: {
      $transaction: (list: Promise<unknown>[]) => Promise.all(list),
      event: { findMany: async () => mem.events },
      project: { findMany: async () => mem.projects },
      todo: {
        findMany: async ({ where }: { where: { updatedAt: { gte?: Date } } }) => {
          mem.todoQueries.push(where);
          const since = where.updatedAt.gte;
          return mem.todos.filter((t) => !since || (t.updatedAt as Date) >= since);
        },
      },
      reminderRun: {
        findUnique: async () => mem.run,
        upsert: async ({ create }: { create: { job: string; doneAt: Date } }) => (mem.run = create),
      },
      notification: {
        findMany: async ({ where }: { where: { dedupKey: { in: string[] } } }) => {
          mem.calls.push("notification.findMany");
          const found = mem.notifications.filter((n) => where.dedupKey.in.includes(n.dedupKey as string));
          await tick(); // 겹친 실행이 둘 다 '아직 없음'을 보게 한다
          return found;
        },
        createManyAndReturn: async ({ data }: { data: Row[] }) => {
          mem.calls.push("notification.create");
          await tick();
          if (mem.failSave) throw new Error("save failed");
          return data.filter((d) => {
            if (d.dedupKey && mem.notifications.some((n) => n.dedupKey === d.dedupKey)) return false;
            mem.notifications.push(d);
            return true;
          });
        },
      },
      pushSubscription: {
        findMany: async ({ where }: { where: { userId: { in: string[] } } }) => {
          mem.calls.push("push.findMany");
          return mem.subs.filter((s) => where.userId.in.includes(s.userId));
        },
        deleteMany: async ({ where }: { where: { id: { in: string[] } } }) => {
          mem.subs = mem.subs.filter((s) => !where.id.in.includes(s.id));
        },
      },
    },
  };
});

const send = vi.hoisted(() => vi.fn());
vi.mock("web-push", () => ({ setVapidDetails: vi.fn(), sendNotification: send }));

import { PUSH_BATCH_TIMEOUT_MS, PUSH_CONCURRENCY, PUSH_TIMEOUT_MS, pushNotifications, saveNotifications } from "@/lib/push";
import { runReminders } from "@/lib/reminders";

const kst = (s: string) => new Date(`${s}+09:00`);
const sub = (userId: string, id = `s-${userId}`): Sub => ({ id, userId, endpoint: `https://push.test/${id}`, p256dh: "p", auth: "a" });
const todo = (id: string, updatedAt: Date, extra: Row = {}) => ({
  id,
  title: id,
  dueDate: kst("2026-12-30T00:00:00"),
  updatedAt,
  projectId: null,
  assigneeId: null,
  createdById: "u1",
  project: null,
  ...extra,
});
const event = (id: string, extra: Row = {}) => ({
  id,
  title: id,
  start: kst("2026-12-30T10:10:00"),
  end: kst("2026-12-30T11:00:00"),
  rrule: null,
  exdates: [],
  remindMinutesBefore: 10,
  projectId: null,
  ownerId: "u1",
  assigneeId: null,
  ...extra,
});
const saved = (n: number, userId = "u1") => Array.from({ length: n }, (_, i) => ({ userId, title: `t${i}`, body: "", link: null }));

beforeEach(() => {
  Object.assign(mem, { notifications: [], events: [], todos: [], projects: [], subs: [], run: null, todoQueries: [], calls: [], failSave: false });
  vi.stubEnv("NEXT_PUBLIC_VAPID_PUBLIC_KEY", "pub");
  vi.stubEnv("VAPID_PRIVATE_KEY", "priv");
  vi.spyOn(console, "error").mockImplementation(() => {});
  send.mockReset().mockResolvedValue({});
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("알림 중복 방지", () => {
  const now = kst("2026-12-30T10:00:30");

  it("이미 보낸 알림은 다시 만들지도 푸시하지도 않는다", async () => {
    mem.events = [event("e1"), event("e2")];
    mem.subs = [sub("u1")];
    expect(await runReminders(now)).toEqual({ events: 2, todos: 0 });
    expect(await runReminders(now)).toEqual({ events: 0, todos: 0 });
    expect(mem.notifications).toHaveLength(2);
    expect(send).toHaveBeenCalledTimes(2);
  });

  it("두 실행이 겹쳐도 한 번만 만들고 한 번만 푸시한다", async () => {
    mem.events = [event("e1"), event("e2")];
    mem.todos = [todo("t1", now)];
    mem.subs = [sub("u1")];
    const results = await Promise.all([runReminders(now), runReminders(now)]);
    expect(results[0].events + results[1].events).toBe(2);
    expect(results[0].todos + results[1].todos).toBe(1);
    expect(mem.notifications).toHaveLength(3);
    expect(send).toHaveBeenCalledTimes(3);
  });

  it("알림 수와 상관없이 확인·저장·구독 조회를 한 번씩만 한다", async () => {
    mem.projects = [{ id: "p1", name: "P", members: Array.from({ length: 10 }, (_, i) => ({ userId: `u${i}` })) }];
    mem.events = Array.from({ length: 20 }, (_, i) => event(`e${i}`, { projectId: "p1" }));
    expect((await runReminders(now)).events).toBe(200);
    expect(mem.calls).toEqual(["notification.findMany", "notification.create", "push.findMany"]);
  });

  it("dedupKey가 없는 알림은 늘 만든다", async () => {
    const n = { userId: "u1", type: "REMOVED", title: "제외" };
    expect(await saveNotifications([n])).toHaveLength(1);
    expect(await saveNotifications([n])).toHaveLength(1);
  });
});

describe("할 일 처리 기록", () => {
  const nine = kst("2026-12-30T09:00:00");
  const old = kst("2026-12-29T12:00:00");

  it("9시 전에는 조회도 기록도 하지 않는다", async () => {
    mem.todos = [todo("t1", old)];
    await runReminders(kst("2026-12-30T08:59:00"));
    expect(mem.todoQueries).toHaveLength(0);
    expect(mem.run).toBeNull();
  });

  it("첫 실행은 전체를 보고, 그 뒤로는 바뀐 할 일만 본다", async () => {
    mem.todos = [todo("t1", old)];
    expect((await runReminders(nine)).todos).toBe(1);
    expect(mem.todoQueries[0].updatedAt.gte).toBeUndefined();
    expect(mem.run?.doneAt).toEqual(nine);

    mem.calls = [];
    expect((await runReminders(kst("2026-12-30T09:01:00"))).todos).toBe(0);
    expect(mem.todoQueries[1].updatedAt.gte).toEqual(kst("2026-12-30T08:50:00"));
    expect(mem.calls).toEqual([]); // 바뀐 것이 없으면 알림을 확인하지도 않는다
  });

  it("9시가 지나 새로 생긴 할 일도 다음 실행에서 한 번 알린다", async () => {
    await runReminders(nine);
    mem.todos = [todo("late", kst("2026-12-30T14:00:20"))];
    await runReminders(kst("2026-12-30T14:00:00"));
    expect((await runReminders(kst("2026-12-30T14:01:00"))).todos).toBe(0); // 앞 실행이 이미 알림
    expect(mem.notifications.map((n) => n.dedupKey)).toEqual(["todo:late:2026-12-30:u1"]);
  });

  it("다음 날 9시에는 다시 전체를 본다", async () => {
    mem.run = { job: "todo", doneAt: kst("2026-12-29T23:59:00") };
    mem.todos = [todo("t1", old)];
    expect((await runReminders(nine)).todos).toBe(1);
  });

  it("저장에 실패하면 기록하지 않아 다음 실행이 다시 처리한다", async () => {
    mem.todos = [todo("t1", old)];
    mem.failSave = true;
    await expect(runReminders(nine)).rejects.toThrow("save failed");
    expect(mem.run).toBeNull();
    mem.failSave = false;
    expect((await runReminders(kst("2026-12-30T09:01:00"))).todos).toBe(1);
  });
});

describe("푸시 전송 제한", () => {
  const never = () => new Promise(() => {});

  it("동시에 보내는 수를 넘지 않는다", async () => {
    let cur = 0;
    let max = 0;
    send.mockImplementation(async () => {
      max = Math.max(max, ++cur);
      await new Promise((r) => setTimeout(r, 1));
      cur--;
    });
    mem.subs = [sub("u1")];
    await pushNotifications(saved(PUSH_CONCURRENCY * 3));
    expect(send).toHaveBeenCalledTimes(PUSH_CONCURRENCY * 3);
    expect(max).toBe(PUSH_CONCURRENCY);
  });

  it("응답 없는 구독은 시간 제한에서 포기하고 다른 사람의 푸시는 보낸다", async () => {
    vi.useFakeTimers();
    mem.subs = [sub("slow"), sub("ok")];
    send.mockImplementation((s: { endpoint: string }) => (s.endpoint.endsWith("s-slow") ? never() : Promise.resolve({})));
    const done = vi.fn();
    void pushNotifications([...saved(100, "slow"), ...saved(3, "ok")]).then(done);
    await vi.advanceTimersByTimeAsync(PUSH_TIMEOUT_MS - 1);
    expect(done).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(done).toHaveBeenCalled();
    const to = (id: string) => send.mock.calls.filter(([s]) => s.endpoint.endsWith(id)).length;
    expect(to("s-ok")).toBe(3);
    expect(to("s-slow")).toBe(PUSH_CONCURRENCY); // 멈춘 구독의 나머지는 건너뛴다
    expect(send.mock.calls[0][2].timeout).toBe(PUSH_TIMEOUT_MS);
  });

  it("모든 구독이 응답하지 않아도 묶음 시간 제한 안에 끝난다", async () => {
    vi.useFakeTimers();
    send.mockImplementation(never);
    const users = Array.from({ length: PUSH_CONCURRENCY * 20 }, (_, i) => `u${i}`);
    mem.subs = users.map((u) => sub(u));
    const done = vi.fn();
    void pushNotifications(users.flatMap((u) => saved(1, u))).then(done);
    await vi.advanceTimersByTimeAsync(PUSH_BATCH_TIMEOUT_MS);
    expect(done).toHaveBeenCalled();
    expect(send.mock.calls.length).toBeLessThan(users.length);
  });

  it("만료된 구독(410)은 지우고, 다른 오류는 그대로 둔다", async () => {
    mem.subs = [sub("u1", "gone"), sub("u1", "bad")];
    send.mockImplementation((s: { endpoint: string }) => Promise.reject({ statusCode: s.endpoint.endsWith("gone") ? 410 : 500 }));
    await pushNotifications(saved(1));
    expect(mem.subs.map((s) => s.id)).toEqual(["bad"]);
  });
});
