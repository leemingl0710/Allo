import { expect, type Page } from "@playwright/test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

/** 개발용 메일함에서 해당 주소로 온 마지막 메일의 제목 */
export function lastSubject(email: string): string | undefined {
  const lines = readFileSync(join(process.cwd(), ".mail-outbox/outbox.jsonl"), "utf8").trim().split("\n");
  return lines.map((l) => JSON.parse(l)).reverse().find((m) => m.to === email)?.subject;
}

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

/**
 * 가입하고 홈으로. opts.company: 회사로 가입(새 회사 + 관리자), opts.invite: 초대 링크 코드로 가입(그 회사 구성원).
 * 기본은 개인 가입.
 */
export async function signup(
  page: Page,
  name: string,
  email: string,
  password = "password123!",
  opts: { company?: string; invite?: string } = {},
) {
  page.on("dialog", (d) => d.accept());
  await go(page, opts.invite ? `/signup?invite=${opts.invite}` : "/signup");
  if (opts.invite) await expect(page.getByText("에 구성원으로 합류합니다.", { exact: false })).toBeVisible();
  else {
    await page.getByRole("button", { name: opts.company ? /^회사/ : /^개인/ }).click();
    if (opts.company) await page.locator("#su-company").fill(opts.company);
  }
  await page.locator("#su-id").fill(`u${email.split("@")[0].replace(/[^a-z0-9_]/g, "")}`.slice(0, 20).padEnd(6, "0"));
  await page.getByRole("button", { name: "중복 확인" }).click();
  await expect(page.getByText("사용할 수 있는 아이디입니다.")).toBeVisible();
  await page.locator("#su-pw").fill(password);
  await page.locator("#su-pw2").fill(password);
  await page.locator("#su-name").fill(name);
  await requestCode(page, email);
  await signupField(page, "인증번호").fill(await readCode(email));
  await page.getByRole("button", { name: "확인", exact: true }).click();
  await expect(page.getByText("이메일 인증이 완료되었습니다.")).toBeVisible();
  await page.getByRole("button", { name: "가입완료" }).click();
  await expect(page).toHaveURL(/\/today/);
}

/** 프로필 메뉴에서 로그아웃하고 로그인 화면까지 기다린다 */
export async function logout(page: Page) {
  await page.getByRole("button", { name: "프로필 메뉴" }).click();
  await page.getByRole("menuitem", { name: "로그아웃" }).click();
  await expect(page).toHaveURL(/\/login/);
  await page.waitForLoadState("networkidle");
}

/** 로그인 화면에서 로그인을 누른다 (결과는 부르는 쪽에서 확인) */
export async function submitLogin(page: Page, login: string, password: string) {
  await page.getByLabel("아이디 또는 이메일").fill(login);
  await page.getByLabel("비밀번호").fill(password);
  const done = page.waitForResponse((r) => r.request().method() === "POST");
  await page.getByRole("button", { name: "로그인" }).click();
  await done;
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

/** 할 일 목록 맨 아래 '새 작업' 줄을 열어 할 일을 추가한다 */
export async function addTodo(page: Page, title: string) {
  await page.getByRole("button", { name: "새 작업" }).click();
  await page.getByLabel("새 할 일").fill(title);
  await page.getByRole("button", { name: "추가", exact: true }).click();
  await expect(page.getByText(title)).toBeVisible();
}

/** 회사 관리자 화면에서 초대 링크를 만들고(이미 있으면 그대로) 코드를 돌려준다 */
export async function createInvite(page: Page) {
  await go(page, "/settings");
  const make = page.getByRole("button", { name: "초대 링크 만들기" });
  if (await make.isVisible()) {
    await make.click();
    await expect(page.getByText("초대 링크를 만들었습니다.")).toBeVisible();
  }
  const link = page.getByLabel("초대 링크 주소");
  await expect(link).toHaveValue(/\/join\/\w+$/);
  return (await link.inputValue()).split("/join/")[1];
}
