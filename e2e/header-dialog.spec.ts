import { expect, test } from "@playwright/test";
import { go, signup, uid } from "./helpers";

test("일정 창을 늦게 받는 사이 다른 창을 열었으면 그 위에 띄우지 않고, 받지 못하면 알린다", async ({ page }) => {
  const id = uid();
  await signup(page, `머리글${id}`, `hd${id}@e2e.test`);

  // 화면이 뜬 뒤에 받는 JS(일정 창)를 붙잡아 둔다. 설정에는 일정 창이 따로 들어 있지 않다
  await go(page, "/memos");
  let release = () => {};
  const held = new Promise<void>((r) => (release = r));
  await page.route("**/_next/static/chunks/**", async (route) => {
    await held;
    await route.continue();
  });
  const register = page.getByRole("button", { name: "일정 등록" });
  await register.click();
  await expect(register).toHaveAttribute("aria-busy", "true");
  await page.getByRole("button", { name: "새 메모" }).click();
  release();
  await expect(register).toHaveAttribute("aria-busy", "false");
  await expect(page.getByRole("dialog", { includeHidden: false })).toHaveCount(1);
  await expect(page.getByRole("dialog").getByRole("heading", { name: "새 메모" })).toBeVisible();

  await page.unroute("**/_next/static/chunks/**");
  await page.route("**/_next/static/chunks/**", (route) => route.abort());
  await page.goto("about:blank");
  await page.unroute("**/_next/static/chunks/**");
  await go(page, "/memos");
  await page.route("**/_next/static/chunks/**", (route) => route.abort());
  await register.click();
  await expect(page.getByText("일정 창을 불러오지 못했습니다.", { exact: false })).toBeVisible();
  // 화면은 그대로 쓸 수 있고, 다시 받으면 열린다
  await page.unroute("**/_next/static/chunks/**");
  await register.click();
  await expect(page.getByRole("dialog").getByRole("heading", { name: "새 일정" })).toBeVisible();
});
