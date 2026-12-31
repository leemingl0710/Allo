import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

type Row = Record<string, unknown>;
type Sub = { id: string; userId: string; endpoint: string; p256dh: string; auth: string; createdAt: Date; stalledAt: Date | null };
type Delivery = { notificationId: string; subscriptionId: string; retryAt: number | null; attempts: number };

/** dedupKey unique 제약과 기기별로 맡는 기록을 흉내 내는 메모리 DB */
const mem = vi.hoisted(() => ({
  notifications: [] as Row[],
  events: [] as Row[],
  todos: [] as Row[],
  projects: [] as Row[],
  subs: [] as Sub[],
  deliveries: [] as Delivery[],
  run: null as { job: string; doneAt: Date } | null,
  todoQueries: [] as { updatedAt: { gte?: Date } }[],
  calls: [] as string[],
  failSave: false,
  id: 0,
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
        findMany: async ({ where }: { where: { dedupKey?: { in: string[] }; createdAt?: { gte: Date }; OR?: { createdAt?: { gte: Date } }[] } }) => {
          if (!where.dedupKey) {
            mem.calls.push("notification.pending");
            const eventSince = where.OR![1].createdAt!.gte;
            const since = (n: Row) => (n.type === "EVENT_REMINDER" ? eventSince : where.createdAt!.gte);
            return mem.notifications.filter((n) => !n.pushedAt && !n.readAt && (n.createdAt as Date) >= since(n));
          }
          const { in: keys } = where.dedupKey;
          mem.calls.push("notification.findMany");
          const found = mem.notifications.filter((n) => keys.includes(n.dedupKey as string));
          await tick(); // 겹친 실행이 둘 다 '아직 없음'을 보게 한다
          return found;
        },
        createManyAndReturn: async ({ data }: { data: Row[] }) => {
          mem.calls.push("notification.create");
          await tick();
          if (mem.failSave) throw new Error("save failed");
          return data.flatMap((d) => {
            if (d.dedupKey && mem.notifications.some((n) => n.dedupKey === d.dedupKey)) return [];
            const row = { id: `n${++mem.id}`, createdAt: new Date(), readAt: null, link: null, ...d };
            mem.notifications.push(row);
            return [row];
          });
        },
      },
      pushSubscription: {
        findMany: async ({ where }: { where: { userId?: { in: string[] }; id?: { in: string[] } } }) => {
          mem.calls.push(where.id ? "push.recheck" : "push.findMany");
          return mem.subs.filter((s) => where.userId?.in.includes(s.userId) ?? where.id!.in.includes(s.id)).map((s) => ({ ...s }));
        },
        updateMany: async ({ where, data }: { where: { id: { in: string[] } }; data: Row }) => {
          for (const s of mem.subs) if (where.id.in.includes(s.id)) Object.assign(s, data);
        },
        deleteMany: async ({ where }: { where: { id: { in: string[] } } }) => {
          mem.subs = mem.subs.filter((s) => !where.id.in.includes(s.id));
        },
      },
    },
  };
});

// 실제 SQL은 push-delivery.db.test.ts에서 확인하고, 여기서는 같은 규칙만 흉내 낸다
vi.mock("@/lib/push-delivery", () => {
  const MAX = 3;
  type Key = { notificationId: string; subscriptionId: string };
  const find = (k: Key) => mem.deliveries.find((d) => d.notificationId === k.notificationId && d.subscriptionId === k.subscriptionId);
  return {
    PUSH_MAX_ATTEMPTS: MAX,
    claimDeliveries: async (list: Key[]) =>
      list.filter((k) => {
        const n = mem.notifications.find((n) => n.id === k.notificationId);
        const s = mem.subs.find((s) => s.id === k.subscriptionId);
        if (!n || n.pushedAt || s?.userId !== n.userId) return false;
        const d = find(k);
        if (d && (d.retryAt === null || d.retryAt > Date.now() || d.attempts >= MAX)) return false;
        if (d) Object.assign(d, { retryAt: Date.now() + 30_000, attempts: d.attempts + 1 });
        else mem.deliveries.push({ ...k, retryAt: Date.now() + 30_000, attempts: 1 });
        return true;
      }),
    finishDeliveries: async (list: (Key & { outcome: string })[]) => {
      for (const { outcome, ...k } of list) {
        const d = find(k);
        if (!d) continue;
        d.retryAt = outcome === "done" || (outcome === "unsure" && d.attempts >= MAX) ? null : Date.now();
        if (outcome === "retry") d.attempts--;
      }
    },
    startedDeliveries: async (ids: string[]) =>
      mem.deliveries.filter((d) => ids.includes(d.notificationId)).map((d) => ({ ...d, finished: d.retryAt === null })),
    settleNotifications: async (ids: string[]) => {
      mem.calls.push("notification.settle");
      for (const n of mem.notifications) {
        if (!ids.includes(n.id as string) || n.pushedAt) continue;
        const left = mem.subs.some((s) => {
          if (s.userId !== n.userId || s.createdAt > (n.createdAt as Date)) return false;
          const d = find({ notificationId: n.id as string, subscriptionId: s.id });
          return !d || (d.retryAt !== null && (d.attempts < MAX || d.retryAt > Date.now()));
        });
        if (left) continue;
        n.pushedAt = new Date();
        mem.deliveries = mem.deliveries.filter((d) => d.notificationId !== n.id);
      }
    },
  };
});

const send = vi.hoisted(() => vi.fn());
const setVapidDetails = vi.hoisted(() => vi.fn());
vi.mock("web-push", () => ({ setVapidDetails, sendNotification: send }));

import {
  EVENT_PUSH_RETRY_MS,
  PUSH_BATCH_TIMEOUT_MS,
  PUSH_CONCURRENCY,
  PUSH_RETRY_MS,
  PUSH_TIMEOUT_MS,
  pushNotifications,
  pushPending,
  saveNotifications,
} from "@/lib/push";
import { PUSH_MAX_ATTEMPTS } from "@/lib/push-delivery";
import { runReminders } from "@/lib/reminders";

const kst = (s: string) => new Date(`${s}+09:00`);
const sub = (userId: string, id = `s-${userId}`): Sub => ({ id, userId, endpoint: `https://fcm.googleapis.com/fcm/send/${id}`, p256dh: "p", auth: "a", createdAt: new Date(0), stalledAt: null });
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
const saved = (n: number, userId = "u1") =>
  saveNotifications(Array.from({ length: n }, (_, i) => ({ userId, type: "T", title: `${userId}-${i}` })));
const unsent = () => mem.notifications.filter((n) => !n.pushedAt).length;

beforeEach(() => {
  Object.assign(mem, { notifications: [], events: [], todos: [], projects: [], subs: [], deliveries: [], run: null, todoQueries: [], calls: [], failSave: false, id: 0 });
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

it("푸시 설정이 잘못되어도 알림 작업은 멈추지 않고, 한 번만 경고한다", async () => {
  const now = kst("2026-12-30T10:00:30");
  vi.resetModules(); // 설정 확인 결과를 기억하지 않은 상태에서 시작한다
  vi.stubEnv("VAPID_SUBJECT", "잘못된-값");
  const real = await vi.importActual<typeof import("web-push")>("web-push");
  setVapidDetails.mockImplementation(real.setVapidDetails);
  const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  try {
    const { runReminders } = await import("@/lib/reminders");
    mem.subs = [sub("u1")];
    mem.events = [event("e1")];
    mem.todos = [todo("t1", now)];
    expect(await runReminders(now)).toEqual({ events: 1, todos: 1 });
    expect(await runReminders(now)).toEqual({ events: 0, todos: 0 });
    expect(mem.notifications).toHaveLength(2);
    expect(unsent()).toBe(2); // 설정을 고치면 이어 보낼 수 있게 남긴다
    expect(send).not.toHaveBeenCalled();
    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn.mock.calls[0][0]).not.toContain("잘못된-값");
    expect(console.error).not.toHaveBeenCalled();
  } finally {
    setVapidDetails.mockReset();
  }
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
    expect(mem.calls).toEqual(["notification.findMany", "notification.create", "notification.pending", "push.findMany", "notification.settle"]);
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
    expect(mem.calls).toEqual(["notification.pending"]); // 바뀐 것이 없으면 이미 보냈는지 확인하지도 않는다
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
    await pushNotifications(await saved(PUSH_CONCURRENCY * 3));
    expect(send).toHaveBeenCalledTimes(PUSH_CONCURRENCY * 3);
    expect(max).toBe(PUSH_CONCURRENCY);
  });

  it("응답 없는 구독은 시간 제한에서 포기하고 다른 사람의 푸시는 보낸다", async () => {
    vi.useFakeTimers();
    mem.subs = [sub("slow"), sub("ok")];
    send.mockImplementation((s: { endpoint: string }) => (s.endpoint.endsWith("s-slow") ? never() : Promise.resolve({})));
    const done = vi.fn();
    const list = Promise.all([saved(100, "slow"), saved(3, "ok")]);
    await vi.advanceTimersByTimeAsync(1);
    void pushNotifications((await list).flat()).then(done);
    await vi.advanceTimersByTimeAsync(PUSH_TIMEOUT_MS - 1);
    expect(done).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(done).toHaveBeenCalled();
    const to = (id: string) => send.mock.calls.filter(([s]) => s.endpoint.endsWith(id)).length;
    expect(to("s-ok")).toBe(3);
    expect(to("s-slow")).toBe(PUSH_CONCURRENCY); // 멈춘 구독의 나머지는 다음 실행에 남긴다
    expect(unsent()).toBe(100); // 시간이 초과된 것도 갔는지 몰라 남긴다
    expect(mem.subs.map((s) => !!s.stalledAt)).toEqual([true, false]);
    expect(send.mock.calls[0][2].timeout).toBe(PUSH_TIMEOUT_MS);
  });

  it("모든 구독이 응답하지 않아도 묶음 시간 제한 안에 끝난다", async () => {
    vi.useFakeTimers();
    send.mockImplementation(never);
    const users = Array.from({ length: PUSH_CONCURRENCY * 20 }, (_, i) => `u${i}`);
    mem.subs = users.map((u) => sub(u));
    const done = vi.fn();
    const list = Promise.all(users.map((u) => saved(1, u)));
    await vi.advanceTimersByTimeAsync(1);
    void pushNotifications((await list).flat()).then(done);
    await vi.advanceTimersByTimeAsync(PUSH_BATCH_TIMEOUT_MS);
    expect(done).toHaveBeenCalled();
    expect(send.mock.calls.length).toBeLessThan(users.length);
    expect(unsent()).toBe(users.length);
  });

  it("만료된 구독(410)은 지우고, 다른 오류는 그대로 둔다", async () => {
    mem.subs = [sub("u1", "gone"), sub("u1", "bad")];
    send.mockImplementation((s: { endpoint: string }) => Promise.reject({ statusCode: s.endpoint.endsWith("gone") ? 410 : 500 }));
    await pushNotifications(await saved(1));
    expect(mem.subs.map((s) => s.id)).toEqual(["bad"]);
  });
});

describe("전송 중에 구독의 주인이 바뀜", () => {
  // 첫 전송들이 끝나기 전에 change를 실행하고, 그 뒤에 보낸 것만 센다
  const sentAfter = async (change: () => void) => {
    mem.subs = [sub("a", "shared"), sub("c")];
    let release = () => {};
    const gate = new Promise<void>((r) => (release = r));
    send.mockImplementation(() => gate);
    const list = [...(await saved(PUSH_CONCURRENCY + 5, "a")), ...(await saved(2, "c"))];
    const done = pushNotifications(list);
    await vi.waitFor(() => expect(send).toHaveBeenCalledTimes(PUSH_CONCURRENCY));
    change();
    release();
    await done;
    return send.mock.calls.slice(PUSH_CONCURRENCY).map(([s, payload]) => [s.endpoint, JSON.parse(payload).title]);
  };
  const toC = [["https://fcm.googleapis.com/fcm/send/s-c", "c-0"], ["https://fcm.googleapis.com/fcm/send/s-c", "c-1"]];

  it("같은 브라우저에서 다른 계정으로 바꾸면 앞 사람의 알림을 보내지 않고 구독은 남긴다", async () => {
    expect(await sentAfter(() => (mem.subs[0].userId = "b"))).toEqual(toC);
    expect(mem.subs.map((s) => [s.id, s.userId])).toEqual([["shared", "b"], ["s-c", "c"]]);
  });

  it("로그아웃해 구독이 지워지면 보내지 않는다", async () => {
    expect(await sentAfter(() => mem.subs.shift())).toEqual(toC);
  });
});

describe("보내지 못한 푸시 이어 보내기", () => {
  const never = () => new Promise(() => {});
  const titles = () => send.mock.calls.map(([, payload]) => JSON.parse(payload).title);

  it("저장한 뒤 멈춘 알림을 다음 실행이 한 번만 보낸다", async () => {
    mem.subs = [sub("u1")];
    await saved(3); // 저장까지만 하고 멈췄다
    await runReminders();
    await runReminders();
    expect(titles()).toEqual(["u1-0", "u1-1", "u1-2"]);
  });

  it("같은 알림을 여러 실행이 함께 맡아도 한 번만 보낸다", async () => {
    mem.subs = [sub("u1"), sub("u1", "s-u1-phone")];
    const list = await saved(30);
    await Promise.all([pushPending(), pushPending(), pushNotifications(list)]);
    expect(send).toHaveBeenCalledTimes(60); // 알림 30개 × 브라우저 2개
  });

  it("기한이 지났거나, 이미 읽었거나, 보낸 것으로 표시된 알림은 보내지 않는다", async () => {
    mem.subs = [sub("u1")];
    await saved(4);
    mem.notifications[0].createdAt = new Date(Date.now() - PUSH_RETRY_MS - 1_000);
    mem.notifications[1].readAt = new Date();
    mem.notifications[2].pushedAt = new Date();
    await pushPending();
    expect(titles()).toEqual(["u1-3"]);
  });

  it("일정 알림은 더 짧은 기한까지만 이어 보낸다", async () => {
    mem.subs = [sub("u1")];
    await saveNotifications(["old", "new"].map((title) => ({ userId: "u1", type: "EVENT_REMINDER", title })));
    mem.notifications[0].createdAt = new Date(Date.now() - EVENT_PUSH_RETRY_MS - 1_000);
    mem.notifications[1].createdAt = new Date(Date.now() - EVENT_PUSH_RETRY_MS + 5_000);
    await pushPending();
    expect(titles()).toEqual(["new"]);
  });

  it("묶음이 끝나 가서 덜 기다린 구독은 멈춘 것으로 표시하지 않는다", async () => {
    vi.useFakeTimers();
    mem.subs = [sub("u1", "first"), ...Array.from({ length: PUSH_CONCURRENCY }, (_, i) => sub("u1", `more${i}`))];
    const list = saved(1);
    await vi.advanceTimersByTimeAsync(1);
    // 첫 전송이 시간을 거의 다 써서 묶음 제한 직전에 마지막 브라우저 차례가 온다
    send.mockImplementationOnce(() => {
      vi.setSystemTime(Date.now() + PUSH_BATCH_TIMEOUT_MS - 1_000);
      return Promise.resolve({});
    });
    send.mockImplementation((s: { endpoint: string }) => (s.endpoint.endsWith(`more${PUSH_CONCURRENCY - 1}`) ? never() : Promise.resolve({})));
    const done = vi.fn();
    void pushNotifications(await list).then(done);
    await vi.advanceTimersByTimeAsync(1_000);
    expect(done).toHaveBeenCalled();
    expect(mem.subs.every((s) => !s.stalledAt)).toBe(true);
  });

  it("보낼 브라우저가 없는 알림은 끝난 것으로 표시해, 나중에 푸시를 켜도 보내지 않는다", async () => {
    await saved(2);
    await pushPending();
    expect(unsent()).toBe(0);
    mem.subs = [sub("u1")];
    await pushPending();
    expect(send).not.toHaveBeenCalled();
  });

  it("응답 없는 구독이 시간을 다 써도 정상 구독은 다음 실행에서 먼저 받는다", async () => {
    vi.useFakeTimers();
    const slow = Array.from({ length: PUSH_CONCURRENCY * 8 }, (_, i) => `slow${i}`);
    mem.subs = [...slow, "ok"].map((u) => sub(u));
    send.mockImplementation((s: { endpoint: string }) => (s.endpoint.includes("slow") ? never() : Promise.resolve({})));
    const run = async () => {
      const done = vi.fn();
      void pushPending().then(done);
      await vi.advanceTimersByTimeAsync(PUSH_BATCH_TIMEOUT_MS);
      expect(done).toHaveBeenCalled();
    };
    const save = async (users: string[]) => {
      const list = Promise.all(users.map((u) => saved(1, u)));
      await vi.advanceTimersByTimeAsync(1);
      await list;
    };
    await save([...slow, "ok"]);
    await run();
    expect(titles()).not.toContain("ok-0"); // 처음 보는 멈춘 구독이 시간을 다 썼다
    await run();
    expect(titles().filter((t) => t === "ok-0")).toHaveLength(1);

    // 이제는 멈춘 구독을 알고 있어 같은 실행에서 정상 구독이 먼저다
    send.mockClear();
    await save([...slow, "ok"]);
    await run();
    expect(titles()[0]).toBe("ok-0");
  });

  it("멈췄던 구독은 한 건만 시험해 보고, 다시 응답하면 표시를 지우고 모두 보낸다", async () => {
    vi.useFakeTimers();
    mem.subs = [{ ...sub("u1"), stalledAt: new Date() }];
    const list = saved(5);
    await vi.advanceTimersByTimeAsync(1);
    await list;
    send.mockImplementation(never);
    void pushPending();
    await vi.advanceTimersByTimeAsync(PUSH_TIMEOUT_MS);
    expect(send).toHaveBeenCalledTimes(1);
    expect(unsent()).toBe(5);

    send.mockReset().mockResolvedValue({});
    await pushPending();
    expect(send).toHaveBeenCalledTimes(5);
    expect(mem.subs[0].stalledAt).toBeNull();
  });

  describe("기기별 전송", () => {
    const timeout = () => Promise.reject(new Error("Socket timeout"));
    const to = (id: string) => send.mock.calls.filter(([s]) => s.endpoint.endsWith(id)).length;

    it("한 기기만 응답하지 않으면 다음 실행이 그 기기에만 다시 보낸다", async () => {
      mem.subs = [sub("u1", "pc"), sub("u1", "phone")];
      await saved(1);
      send.mockImplementation((s: { endpoint: string }) => (s.endpoint.endsWith("phone") ? timeout() : Promise.resolve({})));
      await pushPending();
      expect([to("pc"), to("phone"), unsent()]).toEqual([1, 1, 1]);
      send.mockResolvedValue({});
      await pushPending();
      await pushPending();
      expect([to("pc"), to("phone"), unsent()]).toEqual([1, 2, 0]);
      expect(mem.deliveries).toEqual([]);
      const tags = send.mock.calls.map(([, payload]) => JSON.parse(payload).tag);
      expect(new Set(tags)).toEqual(new Set([mem.notifications[0].id])); // 두 번 가도 화면에는 하나만 남는다
    });

    it("알려진 푸시 서비스가 아닌 구독에는 보내지 않고 지운다", async () => {
      mem.subs = [sub("u1", "pc"), { ...sub("u1", "old"), endpoint: "https://push.example.com/old" }];
      await saved(2);
      await pushPending();
      expect([to("pc"), to("old"), unsent()]).toEqual([2, 0, 0]);
      expect(mem.subs.map((s) => s.id)).toEqual(["pc"]);
    });

    it("계속 응답하지 않으면 정한 횟수까지만 보내고 끝낸다", async () => {
      mem.subs = [sub("u1")];
      await saved(1);
      send.mockImplementation(timeout);
      for (let i = 0; i < 5; i++) await pushPending();
      expect(send).toHaveBeenCalledTimes(PUSH_MAX_ATTEMPTS);
      expect(unsent()).toBe(0);
    });

    it.each([[{ statusCode: 429 }], [{ statusCode: 503 }], [{ code: "ECONNREFUSED" }]])(
      "가지 않은 것이 확실한 실패(%o)는 횟수와 상관없이 기한까지 다시 보낸다",
      async (error) => {
        mem.subs = [sub("u1")];
        await saved(1);
        send.mockImplementation(() => Promise.reject(error));
        for (let i = 0; i < PUSH_MAX_ATTEMPTS + 2; i++) await pushPending();
        expect([send.mock.calls.length, unsent()]).toEqual([PUSH_MAX_ATTEMPTS + 2, 1]);
        send.mockResolvedValue({});
        await pushPending();
        await pushPending();
        expect([send.mock.calls.length, unsent()]).toEqual([PUSH_MAX_ATTEMPTS + 3, 0]);

        await saved(1);
        send.mockImplementation(() => Promise.reject(error));
        await pushPending();
        send.mockClear();
        mem.notifications[1].createdAt = new Date(Date.now() - PUSH_RETRY_MS - 1_000);
        await pushPending();
        expect(send).not.toHaveBeenCalled();
      },
    );

    it.each([[{ statusCode: 400 }], [{ statusCode: 403 }], [new Error("구독 키 오류")]])("다시 보내도 같은 실패(%o)는 한 번에 끝낸다", async (error) => {
      mem.subs = [sub("u1")];
      await saved(1);
      send.mockImplementation(() => Promise.reject(error));
      await pushPending();
      await pushPending();
      expect([send.mock.calls.length, unsent()]).toEqual([1, 0]);
    });

    it.each([[{ statusCode: 500 }], [{ statusCode: 504 }], [{ code: "ECONNRESET" }]])("받은 뒤의 오류일 수 있는 실패(%o)는 정한 횟수까지만 보낸다", async (error) => {
      mem.subs = [sub("u1")];
      await saved(1);
      send.mockImplementation(() => Promise.reject(error));
      for (let i = 0; i < PUSH_MAX_ATTEMPTS + 2; i++) await pushPending();
      expect([send.mock.calls.length, unsent()]).toEqual([PUSH_MAX_ATTEMPTS, 0]);
    });

    it("다시 보내는 것보다 처음 보내는 알림이 먼저다", async () => {
      const bad = Array.from({ length: PUSH_CONCURRENCY * 2 }, (_, i) => `bad${i}`);
      mem.subs = [...bad, "ok"].map((u) => sub(u));
      for (const u of bad) await saved(1, u);
      send.mockImplementation((s: { endpoint: string }) => (s.endpoint.includes("bad") ? Promise.reject({ statusCode: 503 }) : Promise.resolve({})));
      await pushPending();
      await saved(1, "ok");
      send.mockClear();
      await pushPending();
      expect(titles()[0]).toBe("ok-0");
      expect(send).toHaveBeenCalledTimes(bad.length + 1);
    });

    it.each([429, 503])("일시적인 실패(%i)를 받은 구독에는 이번 실행에서 더 보내지 않는다", async (statusCode) => {
      mem.subs = [sub("u1"), sub("u2")];
      await saved(PUSH_CONCURRENCY * 3);
      await saved(1, "u2");
      send.mockImplementation((s: { endpoint: string }) => (s.endpoint.endsWith("s-u1") ? Promise.reject({ statusCode }) : Promise.resolve({})));
      await pushPending();
      expect([to("s-u1"), to("s-u2")]).toEqual([PUSH_CONCURRENCY, 1]);
      expect(unsent()).toBe(PUSH_CONCURRENCY * 3);
    });

    it("보내는 도중 멈춘 실행의 알림은 맡은 시간이 지나면 이어 보낸다", async () => {
      mem.subs = [sub("u1")];
      const [n] = await saved(1);
      mem.deliveries = [{ notificationId: n.id, subscriptionId: "s-u1", retryAt: Date.now() + 1_000, attempts: 1 }];
      await pushPending();
      expect([send.mock.calls.length, unsent()]).toEqual([0, 1]);
      mem.deliveries[0].retryAt = Date.now();
      await pushPending();
      expect([send.mock.calls.length, unsent()]).toEqual([1, 0]);
    });

    it("알림이 생긴 뒤에 켠 기기에는 보내지 않는다", async () => {
      mem.subs = [sub("u1", "pc")];
      await saved(1);
      send.mockImplementation(timeout);
      await pushPending();
      mem.subs.push({ ...sub("u1", "new"), createdAt: new Date(Date.now() + 1_000) });
      send.mockResolvedValue({});
      await pushPending();
      expect([to("pc"), to("new"), unsent()]).toEqual([2, 0, 0]);
    });
  });
});
