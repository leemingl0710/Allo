import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const findMany = vi.fn(async () => []);
const create = vi.fn(async ({ data }: { data: { userId: string; title: string }[] }) => data.map((d, i) => ({ id: `n${i}`, body: "", link: null, ...d })));
vi.mock("@/lib/db", () => ({ db: { pushSubscription: { findMany }, notification: { createManyAndReturn: create } } }));

const { generateVAPIDKeys } = await import("web-push");
const keys = generateVAPIDKeys();
const payload = { title: "t", body: "b", link: "/today" };

describe("푸시 설정", () => {
  beforeEach(() => {
    vi.resetModules();
    vi.clearAllMocks();
    vi.stubEnv("NEXT_PUBLIC_VAPID_PUBLIC_KEY", keys.publicKey);
    vi.stubEnv("VAPID_PRIVATE_KEY", keys.privateKey);
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  it("VAPID_SUBJECT가 잘못되면 한 번만 경고하고 알림은 계속 저장한다", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    vi.stubEnv("VAPID_SUBJECT", "잘못된-값");
    const { pushNotifications, saveNotifications, sendPush } = await import("@/lib/push");
    const saved = await saveNotifications([{ userId: "u", type: "T", title: "t" }]);
    expect(saved).toHaveLength(1);
    await pushNotifications(saved);
    expect(await sendPush("u", payload)).toBe(false);
    expect(findMany).not.toHaveBeenCalled();
    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn.mock.calls[0][0]).not.toContain("잘못된-값");
    expect(error).not.toHaveBeenCalled();
  });

  it("설정이 없으면 경고 없이 false를 돌려준다", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    vi.stubEnv("VAPID_PRIVATE_KEY", "");
    const { sendPush } = await import("@/lib/push");
    expect(await sendPush("u", payload)).toBe(false);
    expect(warn).not.toHaveBeenCalled();
  });

  it("설정이 올바르면 구독을 찾아 보낸다", async () => {
    vi.stubEnv("VAPID_SUBJECT", "mailto:admin@example.com");
    const { sendPush } = await import("@/lib/push");
    expect(await sendPush("u", payload)).toBe(true);
    expect(findMany).toHaveBeenCalledTimes(1);
  });
});
