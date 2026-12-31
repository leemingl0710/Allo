import { PrismaClient } from "@prisma/client";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * 푸시 구독 저장·정리와 테스트 알림 제한을 실제 DB에서 확인한다 (푸시는 보내지 않는다).
 * 알려지지 않은 구독을 모두 지우므로 TEST_DATABASE_URL을 직접 준 때만, 로컬 DB에서만 돈다.
 *   TEST_DATABASE_URL=postgresql://allo:allo@localhost:5433/<DB> npx vitest run tests/push-subscription.db.test.ts
 */
const url = process.env.TEST_DATABASE_URL;
if (url && !["localhost", "127.0.0.1"].includes(new URL(url).hostname)) throw new Error("TEST_DATABASE_URL은 로컬 DB만 쓸 수 있습니다.");

const login = vi.hoisted(() => ({ id: "" }));
const sendPush = vi.hoisted(() => vi.fn(async () => true));
vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("next/server", () => ({ after: () => {} }));
vi.mock("@/lib/push", () => ({ sendPush }));
vi.mock("@/auth", () => ({ requireUser: async () => ({ id: login.id }), auth: async () => ({ user: { id: login.id } }) }));

const [A, B] = ["pst_a", "pst_b"];
const sub = (n: number | string, key = `k${n}`) => ({ endpoint: `https://fcm.googleapis.com/fcm/send/pst-${n}`, keys: { p256dh: key, auth: key } });

describe.skipIf(!url)("푸시 구독 (DB)", () => {
  let db: PrismaClient;
  let actions: typeof import("@/server/actions/notifications");
  let lib: typeof import("@/lib/push-endpoint");
  const clean = async () => {
    await db.user.deleteMany({ where: { id: { startsWith: "pst_" } } });
    await db.rateLimitHit.deleteMany({ where: { key: { startsWith: "test-push:" } } });
  };
  const mine = (userId: string) => db.pushSubscription.findMany({ where: { userId }, orderBy: { createdAt: "asc" } });

  beforeAll(async () => {
    db = new PrismaClient({ datasourceUrl: url });
    (globalThis as unknown as { prisma?: PrismaClient }).prisma = db;
    actions = await import("@/server/actions/notifications");
    lib = await import("@/lib/push-endpoint");
  });
  beforeEach(async () => {
    await clean();
    await db.user.createMany({ data: [A, B].map((id) => ({ id, email: `${id}@pst.test`, name: id, passwordHash: "x" })) });
    login.id = A;
    sendPush.mockClear();
  });
  afterAll(async () => {
    if (!db) return;
    await clean();
    await db.$disconnect();
  });

  it("알려진 푸시 서비스의 구독만 저장한다", async () => {
    expect(await actions.savePushSubscription(sub(1))).toEqual({ ok: true, data: true });
    const r = await actions.savePushSubscription({ ...sub(2), endpoint: "https://push.example.com/abc" });
    expect(r).toEqual({ ok: false, error: "이 브라우저의 푸시 서비스는 지원하지 않습니다." });
    expect(await mine(A)).toHaveLength(1);
  });

  it("같은 구독을 동시에 저장해도 하나만 남고 모두 성공한다", async () => {
    const r = await Promise.all(Array.from({ length: 5 }, () => actions.savePushSubscription(sub(1))));
    expect(r.every((x) => x.ok && x.data)).toBe(true);
    expect(await mine(A)).toHaveLength(1);
  });

  it("다른 계정의 구독은 키까지 같을 때만 넘겨받는다", async () => {
    await actions.savePushSubscription(sub(1));
    login.id = B;
    expect(await actions.savePushSubscription(sub(1, "other"))).toEqual({ ok: true, data: false });
    expect(await mine(A)).toHaveLength(1);
    expect(await actions.savePushSubscription(sub(1))).toEqual({ ok: true, data: true });
    expect(await mine(B)).toHaveLength(1);
  });

  it("상한을 넘으면 오래된 구독부터 지우고 방금 저장한 것은 남긴다", async () => {
    const max = lib.MAX_PUSH_SUBSCRIPTIONS;
    await db.pushSubscription.createMany({
      data: Array.from({ length: max }, (_, i) => ({ userId: A, endpoint: sub(i).endpoint, p256dh: "k", auth: "k", lastUsedAt: new Date(Date.UTC(2026, 0, i + 1)) })),
    });
    await Promise.all(["x", "y", "z"].map((n) => actions.savePushSubscription(sub(n))));
    const left = (await mine(A)).map((s) => s.endpoint);
    expect(left).toHaveLength(max);
    for (const n of ["x", "y", "z", 3]) expect(left).toContain(sub(n).endpoint);
    expect(left).not.toContain(sub(2).endpoint);
  });

  it("먼저 등록했어도 계속 쓰는 브라우저의 구독은 남긴다", async () => {
    await db.pushSubscription.createMany({
      data: Array.from({ length: lib.MAX_PUSH_SUBSCRIPTIONS }, (_, i) => ({ userId: A, endpoint: sub(i).endpoint, p256dh: "k", auth: "k", lastUsedAt: new Date(Date.UTC(2026, 0, i + 1)) })),
    });
    await actions.savePushSubscription(sub(0)); // 앱을 다시 열었다
    await actions.savePushSubscription(sub("new"));
    const left = (await mine(A)).map((s) => s.endpoint);
    expect(left).toContain(sub(0).endpoint);
    expect(left).not.toContain(sub(1).endpoint);
  });

  it("앱을 다시 열어도 연결한 시각은 그대로 두고, 다른 계정으로 넘어오면 새로 적는다", async () => {
    const old = new Date(Date.UTC(2026, 0, 1));
    await db.pushSubscription.create({ data: { userId: A, endpoint: sub(1).endpoint, ...sub(1).keys, createdAt: old, lastUsedAt: old } });
    await actions.savePushSubscription(sub(1));
    const [again] = await mine(A);
    expect(again.createdAt).toEqual(old);
    expect(again.lastUsedAt.getTime()).toBeGreaterThan(old.getTime());
    login.id = B;
    await actions.savePushSubscription(sub(1));
    const [moved] = await mine(B);
    expect(moved.createdAt.getTime()).toBeGreaterThan(old.getTime());
  });

  it("예전에 저장된 알 수 없는 주소만 지운다", async () => {
    const good = ["https://web.push.apple.com/pst", "https://db5p.notify.windows.com/w/?token=pst", "https://updates.push.services.mozilla.com/wpush/v2/pst", sub(1).endpoint];
    const bad = ["http://web.push.apple.com/pst", "https://push.example.com/pst", "https://web.push.apple.com.example.com/pst", "https://example.com/\nhttps://web.push.apple.com/pst"];
    await db.pushSubscription.createMany({ data: [...good, ...bad].map((endpoint) => ({ userId: A, endpoint, p256dh: "k", auth: "k" })) });
    await lib.deleteUnknownPushSubscriptions();
    expect((await mine(A)).map((s) => s.endpoint).sort()).toEqual([...good].sort());
  });

  it("테스트 알림은 정해진 횟수까지만 보낸다", async () => {
    await actions.savePushSubscription(sub(1));
    const r = [];
    for (let i = 0; i < 11; i++) r.push(await actions.sendTestPush());
    expect(r.filter((x) => x.ok)).toHaveLength(10);
    expect(r[10]).toEqual({ ok: false, error: expect.stringContaining("요청이 너무 많습니다") });
    expect(sendPush).toHaveBeenCalledTimes(10);
  });

  it("테스트 알림은 내 구독 중 알 수 없는 주소만 정리하고, 횟수를 넘으면 정리하지도 보내지도 않는다", async () => {
    const old = (userId: string) => ({ userId, endpoint: `https://push.example.com/${userId}`, p256dh: "k", auth: "k" });
    await db.pushSubscription.createMany({ data: [old(A), old(B)] });
    await actions.savePushSubscription(sub(1));
    expect(await actions.sendTestPush()).toMatchObject({ ok: true });
    expect((await mine(A)).map((s) => s.endpoint)).toEqual([sub(1).endpoint]);
    expect(await mine(B)).toHaveLength(1);

    for (let i = 0; i < 9; i++) await actions.sendTestPush();
    await db.pushSubscription.create({ data: old(A) });
    sendPush.mockClear();
    expect(await actions.sendTestPush()).toEqual({ ok: false, error: expect.stringContaining("요청이 너무 많습니다") });
    expect(sendPush).not.toHaveBeenCalled();
    expect(await mine(A)).toHaveLength(2);
  });
});
