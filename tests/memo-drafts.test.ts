import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { claimDrafts, draftsKey, endSession, LOGGED_OUT_USER_COOKIE, markLeftDrafts, readStoredDrafts } from "@/lib/memo-drafts";

const HOUR = 60 * 60 * 1000;
const [U1, U2] = [draftsKey("u1"), draftsKey("u2")];
const DRAFTS = { "new:general": { memoId: null, savedAt: "2026-12-01T00:00:00.000Z" } };
const store = new Map<string, string>();
const jar = new Map<string, string>();
const read = (key: string) => JSON.parse(store.get(key) ?? "null");

beforeEach(() => {
  vi.useFakeTimers({ now: new Date("2026-12-31T00:00:00Z") });
  store.clear();
  jar.clear();
  jar.set("other", "1");
  store.set(U1, JSON.stringify(DRAFTS)).set(U2, JSON.stringify(DRAFTS)).set("allo:push-owner", "u1");
  vi.stubGlobal("localStorage", {
    get length() {
      return store.size;
    },
    key: (i: number) => [...store.keys()][i] ?? null,
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => store.set(k, v),
    removeItem: (k: string) => store.delete(k),
  });
  vi.stubGlobal("document", {
    get cookie() {
      return [...jar].map(([k, v]) => `${k}=${v}`).join("; ");
    },
    set cookie(line: string) {
      const [, name, value] = line.match(/^([^=]+)=([^;]*)/)!;
      if (/max-age=0/.test(line)) jar.delete(name);
      else jar.set(name, value);
    },
  });
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("endSession", () => {
  const redirectTo = (url: string) => Object.assign(new Error("redirect"), { digest: `NEXT_REDIRECT;push;${url};307;` });
  /** 서버가 세션을 끝내고 이동시킨다. userId는 쓸 수 있던 세션일 때만 온다 */
  const action = (url: string, userId?: string) => async () => {
    if (userId) jar.set(LOGGED_OUT_USER_COOKIE, userId);
    throw redirectTo(url);
  };

  it.each(["/login", "/login?withdrawn=1"])("쓸 수 있는 세션에서 로그아웃 · 탈퇴하면(%s) 그 사용자의 임시저장만 지우고 이동은 그대로 이어진다", async (url) => {
    await expect(endSession(action(url, "u1"))).rejects.toThrow("redirect");
    expect([...store.keys()]).toEqual([U2, "allo:push-owner"]);
    expect([...jar.keys()]).toEqual(["other"]);
  });

  it("결과 없이 끝나도(브라우저가 직접 이동) 지운다", async () => {
    await endSession(async () => void jar.set(LOGGED_OUT_USER_COOKIE, "u1"));
    expect(store.has(U1)).toBe(false);
  });

  it("이미 끝난 세션에서 로그아웃하면 남긴다", async () => {
    await expect(endSession(action("/login"))).rejects.toThrow("redirect");
    await endSession(async () => undefined);
    expect(read(U1)).toEqual(DRAFTS);
  });

  it("앞선 로그아웃이 남긴 값으로는 지우지 않는다", async () => {
    jar.set(LOGGED_OUT_USER_COOKIE, "u1");
    await expect(endSession(action("/login"))).rejects.toThrow("redirect");
    expect(read(U1)).toEqual(DRAFTS);
  });

  it("실패하면 임시저장을 남긴다", async () => {
    await expect(endSession(async () => ({ ok: false }))).resolves.toEqual({ ok: false });
    await expect(endSession(() => Promise.reject(new Error("offline")))).rejects.toThrow("offline");
    expect(read(U1)).toEqual(DRAFTS);
  });
});

describe("남은 임시저장", () => {
  it("로그인하면 다른 사용자의 임시저장만 지운다", () => {
    claimDrafts("u1");
    expect([...store.keys()]).toEqual([U1, "allo:push-owner"]);
    expect(read(U1)).toEqual(DRAFTS);
  });

  it("기한 안에 다시 로그인하면 이어서 쓰고 기한은 없어진다", () => {
    markLeftDrafts();
    vi.advanceTimersByTime(24 * HOUR - 1);
    expect(readStoredDrafts(U1)).toMatchObject(DRAFTS);
    claimDrafts("u1");
    expect(read(U1)).toEqual(DRAFTS);
    vi.advanceTimersByTime(48 * HOUR);
    expect(readStoredDrafts(U1)).toEqual(DRAFTS);
  });

  it("24시간이 지나면 없는 것으로 보고, 로그인 화면이나 로그인한 화면에서 지운다", () => {
    markLeftDrafts();
    vi.advanceTimersByTime(12 * HOUR);
    markLeftDrafts(); // 로그인 화면을 다시 열어도 기한은 늘지 않는다
    vi.advanceTimersByTime(12 * HOUR);
    expect(readStoredDrafts(U1)).toBeNull();
    const left = new Map(store);
    markLeftDrafts();
    expect([...store.keys()]).toEqual(["allo:push-owner"]);
    for (const [k, v] of left) store.set(k, v);
    claimDrafts("u1");
    expect([...store.keys()]).toEqual(["allo:push-owner"]);
  });

  it("남겨진 때가 없는 예전 형식은 방금 남긴 것으로 본다", () => {
    expect(readStoredDrafts(U1)).toEqual(DRAFTS);
    markLeftDrafts();
    expect(read(U1)).toEqual({ ...DRAFTS, leftAt: Date.now() });
  });

  it("깨진 값은 없는 것으로 보고, 저장소를 쓸 수 없어도 오류를 내지 않는다", () => {
    for (const v of ["{", "[]", "1"]) {
      store.set(U1, v);
      expect(readStoredDrafts(U1)).toBeNull();
    }
    vi.stubGlobal("localStorage", undefined);
    expect(() => [markLeftDrafts(), claimDrafts("u1"), readStoredDrafts(U1)]).not.toThrow();
  });
});
