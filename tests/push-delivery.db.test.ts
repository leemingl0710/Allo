import { PrismaClient } from "@prisma/client";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * 기기별 푸시 기록이 실제 DB의 잠금·동시 실행에서도 맞는지 확인한다 (web-push는 가짜라 실제로 보내지 않는다).
 * 다른 DB 테스트와 함께 돌아도 서로 건드리지 않게 자기 알림만 보낸다. TEST_DATABASE_URL을 직접 준 때만, 로컬 DB에서만 돈다.
 *   TEST_DATABASE_URL=postgresql://allo:allo@localhost:5433/<DB> npx vitest run tests/push-delivery.db.test.ts
 */
const url = process.env.TEST_DATABASE_URL;
if (url && !["localhost", "127.0.0.1"].includes(new URL(url).hostname)) throw new Error("TEST_DATABASE_URL은 로컬 DB만 쓸 수 있습니다.");

const send = vi.hoisted(() => vi.fn());
vi.mock("web-push", () => ({ setVapidDetails: () => {}, sendNotification: send }));

describe.skipIf(!url)("기기별 푸시 기록 (DB)", () => {
  let db: PrismaClient;
  let push: typeof import("@/lib/push");
  let delivery: typeof import("@/lib/push-delivery");
  const clean = () => db.user.deleteMany({ where: { id: { startsWith: "pdt_" } } });

  beforeAll(async () => {
    vi.stubEnv("NEXT_PUBLIC_VAPID_PUBLIC_KEY", "pub");
    vi.stubEnv("VAPID_PRIVATE_KEY", "priv");
    db = new PrismaClient({ datasourceUrl: url });
    (globalThis as unknown as { prisma?: PrismaClient }).prisma = db;
    push = await import("@/lib/push");
    delivery = await import("@/lib/push-delivery");
  });
  afterAll(async () => {
    vi.unstubAllEnvs();
    if (!db) return;
    await clean();
    await db.$disconnect();
  });
  beforeEach(async () => {
    await clean();
    send.mockReset().mockResolvedValue({});
    vi.spyOn(console, "error").mockImplementation(() => {});
    await db.user.createMany({ data: ["a", "b"].map((n) => ({ id: `pdt_${n}`, email: `pdt_${n}@test.local`, name: n, passwordHash: "x" })) });
    await db.pushSubscription.createMany({ data: ["pc", "phone"].map((n) => ({ id: `pdt_${n}`, userId: "pdt_a", endpoint: `https://fcm.googleapis.com/fcm/send/pdt_${n}`, p256dh: "p", auth: "a" })) });
  });

  const save = (n: number) => push.saveNotifications(Array.from({ length: n }, (_, i) => ({ userId: "pdt_a", type: "T", title: `t${i}` })));
  const unsent = () => db.notification.count({ where: { userId: "pdt_a", pushedAt: null } });
  const rows = () => db.pushDelivery.findMany({ where: { subscriptionId: { startsWith: "pdt_" } }, orderBy: { subscriptionId: "asc" } });
  const to = (id: string) => send.mock.calls.filter(([s]) => s.endpoint.endsWith(id)).length;
  const failPhone = (error: unknown) =>
    send.mockImplementation(async (s: { endpoint: string }) => {
      if (s.endpoint.endsWith("phone")) throw error;
    });

  it("여러 실행이 겹쳐도 기기마다 한 번만 보내고, 끝나면 기록을 지운다", async () => {
    const list = await save(60);
    await Promise.all(Array.from({ length: 4 }, () => push.pushNotifications(list)));
    expect(send).toHaveBeenCalledTimes(120);
    expect(await unsent()).toBe(0);
    expect(await rows()).toEqual([]);
    await push.pushNotifications(list); // 끝난 알림은 목록을 다시 받아도 보내지 않는다
    expect(send).toHaveBeenCalledTimes(120);
  });

  it("응답하지 않은 기기에만 다시 보내고, 정한 횟수에서 끝낸다", async () => {
    const list = await save(1);
    failPhone(new Error("Socket timeout"));
    await push.pushNotifications(list);
    expect((await rows()).map((r) => [r.subscriptionId, r.retryAt === null, r.attempts])).toEqual([["pdt_pc", true, 1], ["pdt_phone", false, 1]]);
    expect(await unsent()).toBe(1);
    for (let i = 0; i < 4; i++) await push.pushNotifications(list);
    expect([to("pc"), to("phone")]).toEqual([1, delivery.PUSH_MAX_ATTEMPTS]);
    expect(await unsent()).toBe(0);
    expect(await rows()).toEqual([]);
  });

  it("다시 보낼 차례인 구독도 알려진 푸시 서비스가 아니면 보내지 않고 지운다", async () => {
    await save(1);
    failPhone(new Error("Socket timeout"));
    await push.pushPending();
    expect(await unsent()).toBe(1);
    await db.pushSubscription.update({ where: { id: "pdt_phone" }, data: { endpoint: "https://push.example.com/pdt_phone" } });
    send.mockReset().mockResolvedValue({});
    await push.pushPending();
    expect(send).not.toHaveBeenCalled();
    expect(await db.pushSubscription.findMany({ where: { userId: "pdt_a" }, select: { id: true } })).toEqual([{ id: "pdt_pc" }]);
    expect(await unsent()).toBe(0);
    expect(await rows()).toEqual([]);
  });

  it("가지 않은 것이 확실한 실패는 횟수에서 빼고 계속 다시 보낸다", async () => {
    const list = await save(1);
    failPhone({ statusCode: 503 });
    for (let i = 0; i < 5; i++) await push.pushNotifications(list);
    expect([to("pc"), to("phone"), await unsent()]).toEqual([1, 5, 1]);
    send.mockResolvedValue({});
    await push.pushNotifications(list);
    expect([to("pc"), to("phone"), await unsent()]).toEqual([1, 6, 0]);
  });

  it("보내는 중인 기기는 맡지 못하고, 맡은 시간이 지나면 넘겨받는다", async () => {
    const [n] = await save(1);
    const key = { notificationId: n.id, subscriptionId: "pdt_pc" };
    expect(await delivery.claimDeliveries([key])).toEqual([key]);
    expect(await delivery.claimDeliveries([key])).toEqual([]);
    await db.pushDelivery.updateMany({ where: key, data: { retryAt: new Date(Date.now() - 1_000) } });
    expect(await delivery.claimDeliveries([key])).toEqual([key]);
  });

  it("겹친 실행이 같은 기록을 서로 다른 순서로 다뤄도 교착되지 않는다", async () => {
    const list = await save(20);
    const keys = list.flatMap((n) => ["pdt_pc", "pdt_phone"].map((subscriptionId) => ({ notificationId: n.id, subscriptionId })));
    await delivery.claimDeliveries(keys);
    const back = [...keys].reverse().map((k) => ({ ...k, outcome: "retry" as const }));
    for (let i = 0; i < 20; i++)
      await Promise.all([delivery.finishDeliveries(back), delivery.claimDeliveries(keys), delivery.finishDeliveries(back), delivery.claimDeliveries(keys)]);
  });

  it("지워졌거나 다른 계정으로 넘어간 구독은 맡지 못한다", async () => {
    const [n] = await save(1);
    await db.pushSubscription.update({ where: { id: "pdt_pc" }, data: { userId: "pdt_b" } });
    await db.pushSubscription.delete({ where: { id: "pdt_phone" } });
    const keys = ["pdt_pc", "pdt_phone"].map((subscriptionId) => ({ notificationId: n.id, subscriptionId }));
    expect(await delivery.claimDeliveries(keys)).toEqual([]);
  });

  it("만료된 구독(410)은 기록과 함께 지우고 알림을 끝낸다", async () => {
    const list = await save(3);
    failPhone({ statusCode: 410 });
    await push.pushNotifications(list);
    expect(await db.pushSubscription.count({ where: { userId: "pdt_a" } })).toBe(1);
    expect(await unsent()).toBe(0);
    expect(await rows()).toEqual([]);
  });

  it("알림이 생긴 뒤에 켠 기기는 기다리지 않는다", async () => {
    const list = await save(1);
    await db.pushSubscription.updateMany({ where: { id: "pdt_phone" }, data: { createdAt: new Date(Date.now() + 60_000) } });
    await push.pushNotifications(list);
    expect([to("pc"), to("phone"), await unsent()]).toEqual([1, 0, 0]);
  });
});
