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

/**
 * 가입 화면 입력칸. 라벨 뒤에 필수 표시(*)가 붙어 있어 { exact: true }로는 찾지 못하므로
 * "라벨" 또는 "라벨*"만 맞춘다 (예: '비밀번호'가 '비밀번호 확인'과 섞이지 않게).
 */
export const signupField = (page: Page, label: string) => page.getByLabel(new RegExp(`^${label}\\*?$`));

export const uid = () => Math.random().toString(36).slice(2, 8);

/** 가입 화면에서 이메일 입력 → 인증번호 받기까지 */
export async function requestCode(page: Page, email: string) {
  await page.getByLabel("이메일 주소").fill(email); // 전체 주소를 넣으면 @ 앞뒤로 나뉜다
  await page.getByRole("button", { name: "인증번호 받기" }).click();
  await expect(signupField(page, "인증번호")).toBeVisible();
}

export async function signup(page: Page, name: string, email: string, password = "password123!") {
  page.on("dialog", (d) => d.accept());
  await go(page, "/signup");
  await signupField(page, "아이디").fill(`u${email.split("@")[0].replace(/[^a-z0-9_]/g, "")}`.slice(0, 20).padEnd(6, "0"));
  await page.getByRole("button", { name: "중복 확인" }).click();
  await expect(page.getByText("사용할 수 있는 아이디입니다.")).toBeVisible();
  await signupField(page, "비밀번호").fill(password);
  await page.getByLabel("비밀번호 확인").fill(password);
  await page.getByLabel("이름").fill(name);
  await requestCode(page, email);
  await signupField(page, "인증번호").fill(await readCode(email));
  await page.getByRole("button", { name: "확인", exact: true }).click();
  await expect(page.getByText("이메일 인증이 완료되었습니다.")).toBeVisible();
  await page.getByRole("button", { name: "가입완료" }).click();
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
