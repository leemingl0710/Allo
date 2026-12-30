import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { endSession } from "@/lib/memo-drafts";

const KEY = "allo:memo-drafts:u1";
const store = new Map<string, string>();
beforeEach(() => {
  store.clear();
  store.set(KEY, "{}").set("allo:memo-drafts:u2", "{}").set("allo:push-owner", "u1");
  vi.stubGlobal("localStorage", { removeItem: (k: string) => store.delete(k) });
});
afterEach(() => vi.unstubAllGlobals());

it("로그인 화면으로 보내면 그 사용자의 임시저장만 지우고 이동은 그대로 이어진다", async () => {
  const redirect = Object.assign(new Error("redirect"), { digest: "NEXT_REDIRECT;push;/login;307;" });
  await expect(endSession("u1", () => Promise.reject(redirect))).rejects.toBe(redirect);
  expect([...store.keys()]).toEqual(["allo:memo-drafts:u2", "allo:push-owner"]);
});

it("결과 없이 끝나면(브라우저가 직접 이동) 반드시 로그아웃하는 액션일 때만 지운다", async () => {
  await endSession("u1", async () => undefined);
  expect(store.has(KEY)).toBe(true);
  await endSession("u1", async () => undefined, true);
  expect(store.has(KEY)).toBe(false);
});

it("이미 끝난 세션이라 /logout으로 가면 남긴다", async () => {
  const redirect = Object.assign(new Error("redirect"), { digest: "NEXT_REDIRECT;push;/logout;307;" });
  await expect(endSession("u1", () => Promise.reject(redirect))).rejects.toBe(redirect);
  expect(store.has(KEY)).toBe(true);
});

it("실패하면 임시저장을 남긴다", async () => {
  await expect(endSession("u1", async () => ({ ok: false }))).resolves.toEqual({ ok: false });
  await expect(endSession("u1", () => Promise.reject(new Error("offline")))).rejects.toThrow("offline");
  expect(store.has(KEY)).toBe(true);
});
