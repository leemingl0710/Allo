import { expect, test } from "@playwright/test";
import { go, signup, uid } from "./helpers";

test("모든 응답에 보안 헤더를 붙인다", async ({ request }) => {
  for (const url of ["/login", "/sw.js", "/api/cron/reminders"]) {
    const h = (await request.get(url)).headers();
    expect(h["content-security-policy"], url).toBe("frame-ancestors 'none'");
    expect(h["content-security-policy-report-only"], url).toContain("script-src 'self'");
    expect(h["x-frame-options"], url).toBe("DENY");
    expect(h["x-content-type-options"], url).toBe("nosniff");
    expect(h["referrer-policy"], url).toBe("strict-origin-when-cross-origin");
    expect(h["x-powered-by"], url).toBeUndefined();
  }
});

test("달력·글꼴·서비스 워커가 시험 중인 CSP를 어기지 않는다", async ({ page }) => {
  const violations: string[] = [];
  // eval 위반은 뺀다: 가입 화면의 zod가 쓸 수 있는지 시험만 한다 (next.config.ts 참고)
  page.on("console", (m) => {
    if (m.text().includes("Content Security Policy") && !m.text().includes("'unsafe-eval'")) violations.push(m.text());
  });
  const id = uid();
  await signup(page, `헤더${id}`, `h${id}@e2e.test`);
  for (const url of ["/calendar", "/memos", "/routines", "/settings"]) await go(page, url);
  await go(page, "/calendar");
  await expect(page.locator(".fc")).toBeVisible();
  expect(await page.evaluate(() => [...document.fonts].some((f) => f.family.includes("Pretendard") && f.status === "loaded"))).toBe(true);
  const state = await page.evaluate(async () => {
    await navigator.serviceWorker.register("/sw.js");
    return (await navigator.serviceWorker.ready).active?.state;
  });
  expect(["activating", "activated"]).toContain(state);
  expect(violations).toEqual([]);
});
