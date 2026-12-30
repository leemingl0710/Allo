import { beforeEach, afterEach, describe, expect, it, vi } from "vitest";

const runReminders = vi.hoisted(() => vi.fn(async () => ({ events: 1, todos: 2 })));
const deleteUnknownPushSubscriptions = vi.hoisted(() => vi.fn(async () => 0));
const deleteExpiredVerifications = vi.hoisted(() => vi.fn(async () => 0));
vi.mock("@/lib/verification", () => ({ deleteExpiredVerifications }));
vi.mock("@/lib/reminders", () => ({ runReminders }));
vi.mock("@/lib/push-endpoint", () => ({ deleteUnknownPushSubscriptions }));
const { GET } = await import("@/app/api/cron/reminders/route");

const call = (authorization?: string) => GET(new Request("http://localhost/api/cron/reminders", { headers: authorization ? { authorization } : {} }));

describe("알림 작업 주소", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubEnv("CRON_SECRET", "test-secret");
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  it("비밀값이 맞으면 알림 작업을 하고 결과를 돌려준다", async () => {
    const res = await call("Bearer test-secret");
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ events: 1, todos: 2 });
    expect(deleteExpiredVerifications).toHaveBeenCalledTimes(1);
  });

  it.each([undefined, "", "Bearer ", "Bearer test-secre", "Bearer test-secret2", "test-secret"])("비밀값이 다르면 401: %j", async (header) => {
    expect((await call(header)).status).toBe(401);
    expect(runReminders).not.toHaveBeenCalled();
  });

  it("CRON_SECRET이 비어 있으면 받지 않는다", async () => {
    vi.stubEnv("CRON_SECRET", "");
    expect((await call("Bearer ")).status).toBe(401);
  });

  it("정리에 실패해도 알림 작업은 한다", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    deleteUnknownPushSubscriptions.mockRejectedValueOnce(new Error("x"));
    deleteExpiredVerifications.mockRejectedValueOnce(new Error("x"));
    expect((await call("Bearer test-secret")).status).toBe(200);
    expect(runReminders).toHaveBeenCalledTimes(1);
    expect(error).toHaveBeenCalledTimes(2);
  });
});
