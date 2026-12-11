import { expect, type Page } from "@playwright/test";

/** 이동 후 하이드레이션까지 대기 */
export async function go(page: Page, url: string) {
  const res = await page.goto(url);
  await page.waitForLoadState("networkidle");
  return res;
}

export const uid = () => Math.random().toString(36).slice(2, 8);

export async function signup(page: Page, name: string, email: string, password = "password123") {
  page.on("dialog", (d) => d.accept());
  await go(page, "/signup");
  await page.getByLabel("이름").fill(name);
  await page.getByLabel("이메일").fill(email);
  await page.getByLabel("비밀번호").fill(password);
  await page.getByRole("button", { name: "회원가입" }).click();
  await expect(page).toHaveURL(/\/today/);
}

export async function createProject(page: Page, name: string) {
  await page.getByRole("button", { name: "프로젝트 추가" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("이름").fill(name);
  await dialog.getByRole("button", { name: "만들기" }).click();
  await expect(page).toHaveURL(/\/projects\//);
  await expect(page.getByRole("heading", { name })).toBeVisible();
  await page.waitForLoadState("networkidle");
  return page.url().split("/projects/")[1].split("?")[0];
}
