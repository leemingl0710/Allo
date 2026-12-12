import { expect, type Page } from "@playwright/test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

/** 개발용 메일함(.mail-outbox)에서 해당 주소로 온 마지막 인증번호를 읽는다 */
export async function readCode(email: string) {
  for (let i = 0; i < 20; i++) {
    try {
      const lines = readFileSync(join(process.cwd(), ".mail-outbox/outbox.jsonl"), "utf8").trim().split("\n");
      const mail = lines.map((l) => JSON.parse(l)).reverse().find((m) => m.to === email);
      const code = mail?.subject.match(/(\d{6})/)?.[1];
      if (code) return code as string;
    } catch {}
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error(`인증번호를 찾지 못함: ${email}`);
}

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
  await page.getByLabel("이메일").fill(email);
  await page.getByRole("button", { name: "인증번호 받기" }).click();
  await expect(page.getByLabel("인증번호")).toBeVisible();
  await page.getByLabel("인증번호").fill(await readCode(email));
  await page.getByRole("button", { name: "확인" }).click();
  await page.getByLabel("이름").fill(name);
  await page.getByLabel("비밀번호").fill(password);
  await page.getByRole("button", { name: "가입 완료" }).click();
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
