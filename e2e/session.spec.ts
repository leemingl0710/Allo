import { expect, test, type Browser, type Page } from "@playwright/test";
import { randomBytes } from "node:crypto";
import { makeInviteCode } from "../src/lib/company";
import { db } from "./db";
import { go, logout, signup, submitLogin, uid } from "./helpers";

const isSession = (c: { name: string }) => c.name.includes("authjs.session-token");
const sessionCookies = async (page: Page) => (await page.context().cookies()).filter(isSession);

/** 다른 기기에서 같은 계정으로 로그인한다 */
async function otherDevice(browser: Browser, email: string) {
  const page = await (await browser.newContext()).newPage();
  await go(page, "/login");
  await submitLogin(page, email, "password123!");
  await expect(page).toHaveURL(/\/today/);
  await page.waitForLoadState("networkidle");
  return page;
}

test("비밀번호를 바꾸면 이 기기는 그대로 쓰고 다른 기기는 로그아웃된다", async ({ page, browser }) => {
  const id = uid();
  const email = `s${id}@e2e.test`;
  await signup(page, `세션${id}`, email);
  const other = await otherDevice(browser, email);
  const acting = await otherDevice(browser, email);

  const { id: userId } = await db.user.findUniqueOrThrow({ where: { email } });
  await db.pushSubscription.create({ data: { userId, endpoint: `https://push.test/${id}`, p256dh: "k", auth: "a" } });

  await go(page, "/settings");
  await page.getByLabel("현재 비밀번호").fill("password123!");
  await page.getByLabel("새 비밀번호").first().fill("newpassword1!");
  await page.getByLabel("새 비밀번호 확인").fill("newpassword1!");
  await page.getByRole("button", { name: "비밀번호 변경" }).click();
  await expect(page.getByText("비밀번호를 변경했습니다.")).toBeVisible();
  await expect(page).toHaveURL(/\/settings/);
  await go(page, "/today");
  await expect(page).toHaveURL(/\/today/);

  expect(await db.pushSubscription.count({ where: { userId } })).toBe(0);

  // 다른 기기: 새로 여는 화면은 로그인으로 가고, 열려 있던 화면에서는 저장되지 않고 이유를 알린다
  await go(other, "/today");
  await expect(other).toHaveURL(/\/login/);
  expect(await sessionCookies(other)).toEqual([]);
  await acting.getByRole("button", { name: "프로젝트 추가" }).click();
  await acting.getByRole("dialog").getByLabel("이름").fill(`끝난 세션${id}`);
  await acting.getByRole("dialog").getByRole("button", { name: "만들기" }).click();
  await expect(acting.getByText("로그아웃된 세션입니다.")).toBeVisible();
  await expect(acting.getByRole("dialog").getByLabel("이름")).toHaveValue(`끝난 세션${id}`);
  expect(await db.project.count({ where: { name: `끝난 세션${id}` } })).toBe(0);

  await go(acting, "/today");
  await expect(acting).toHaveURL(/\/login/);
  expect(await sessionCookies(acting)).toEqual([]);

  await submitLogin(other, email, "newpassword1!");
  await expect(other).toHaveURL(/\/today/);
});

test("비밀번호를 바꾼 뒤 늦게 온 응답이 예전 세션 쿠키를 되살려도 이 기기는 계속 쓰고, 로그아웃하면 끝난다", async ({ page, browser }) => {
  const id = uid();
  const email = `l${id}@e2e.test`;
  await signup(page, `늦음${id}`, email);
  await go(page, "/settings");
  await page.waitForLoadState("networkidle");
  const late = await sessionCookies(page); // 바꾸기 전에 출발한 요청의 응답이 심을 쿠키
  await page.getByLabel("현재 비밀번호").fill("password123!");
  await page.getByLabel("새 비밀번호").first().fill("newpassword1!");
  await page.getByLabel("새 비밀번호 확인").fill("newpassword1!");
  await page.getByRole("button", { name: "비밀번호 변경" }).click();
  await expect(page.getByText("비밀번호를 변경했습니다.")).toBeVisible();
  await page.waitForLoadState("networkidle");

  // 열려 있던 화면에서 저장해도, 새로 열어도 이어서 쓴다
  await page.context().addCookies(late);
  await page.getByLabel("이름").fill(`이어씀${id}`);
  await page.getByRole("button", { name: "저장" }).first().click();
  await expect.poll(async () => (await db.user.findUniqueOrThrow({ where: { email } })).name).toBe(`이어씀${id}`);
  await page.waitForLoadState("networkidle");
  await page.context().addCookies(late);
  await go(page, "/today");
  await expect(page).toHaveURL(/\/today/);

  // 같은 예전 쿠키를 가진 다른 기기는 쓸 수 없다
  const other = await (await browser.newContext()).newPage();
  await other.context().addCookies(late);
  await go(other, "/today");
  await expect(other).toHaveURL(/\/login/);

  await page.waitForLoadState("networkidle");
  await logout(page);
  await page.context().addCookies(late);
  await go(page, "/today");
  await expect(page).toHaveURL(/\/login/);
  expect(await sessionCookies(page)).toEqual([]);
});

test("모든 기기에서 로그아웃하면 이 기기와 다른 기기가 모두 로그아웃된다", async ({ page, browser }) => {
  const id = uid();
  const email = `e${id}@e2e.test`;
  await signup(page, `모두${id}`, email); // confirm 창은 signup이 받아 준다
  const other = await otherDevice(browser, email);
  await go(page, "/settings");
  await page.getByRole("button", { name: "모든 기기에서 로그아웃" }).click();
  await expect(page).toHaveURL(/\/login/);
  expect(await sessionCookies(page)).toEqual([]);
  await go(other, "/memos");
  await expect(other).toHaveURL(/\/login/);

  await submitLogin(page, email, "password123!");
  await expect(page).toHaveURL(/\/today/);
});

test("/logout 주소를 열어도 쓸 수 있는 세션은 그대로 두고, 계정이 없으면 세션을 지운다", async ({ page }) => {
  const id = uid();
  const email = `o${id}@e2e.test`;
  await signup(page, `주소${id}`, email);
  await go(page, "/logout");
  await expect(page).toHaveURL(/\/today/);
  expect((await sessionCookies(page)).length).toBeGreaterThan(0);

  await db.user.delete({ where: { email } });
  await go(page, "/today");
  await expect(page).toHaveURL(/\/login/);
  expect(await sessionCookies(page)).toEqual([]);
});

test("로그아웃하면 이 브라우저에 남은 메모 임시저장을 지운다", async ({ page }) => {
  const id = uid();
  const email = `d${id}@e2e.test`;
  await signup(page, `초안${id}`, email);
  const { id: userId } = await db.user.findUniqueOrThrow({ where: { email } });
  const keys = () => page.evaluate(() => Object.keys(localStorage).filter((k) => k.startsWith("allo:memo-drafts:")));
  await page.evaluate((k) => localStorage.setItem(k, "{}"), `allo:memo-drafts:${userId}`);
  expect(await keys()).toHaveLength(1);
  await logout(page);
  expect(await keys()).toEqual([]);
});

test("이미 끝난 세션에서 로그아웃하면 메모 임시저장을 남기고, 다른 사용자가 로그인하면 지운다", async ({ page, browser }) => {
  const id = uid();
  const [email, email2] = [`k${id}@e2e.test`, `l${id}@e2e.test`];
  // 두 번째 사용자는 다른 브라우저에서 미리 가입해 둔다
  await signup(await (await browser.newContext()).newPage(), `다음${id}`, email2);
  await signup(page, `남김${id}`, email);
  const { id: userId } = await db.user.findUniqueOrThrow({ where: { email } });
  const stored = () => page.evaluate((k) => localStorage.getItem(k), `allo:memo-drafts:${userId}`);
  const other = await otherDevice(browser, email);

  await go(page, "/memos");
  await page.getByRole("button", { name: "새 메모" }).click();
  await page.getByRole("dialog").getByLabel("제목").fill(`초안 ${id}`);
  await page.getByRole("dialog").getByPlaceholder("작업 노트", { exact: false }).fill(`쓰던 내용 ${id}`);
  other.on("dialog", (d) => d.accept());
  await go(other, "/settings");
  await other.getByRole("button", { name: "모든 기기에서 로그아웃" }).click();
  await expect(other).toHaveURL(/\/login/);

  await page.getByRole("dialog").getByRole("button", { name: "저장", exact: true }).click();
  await expect(page.getByText("다시 로그인해 주세요", { exact: false }).first()).toBeVisible();
  await page.getByRole("dialog").getByRole("button", { name: "닫기", exact: true }).last().click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await logout(page);
  expect(await stored()).toContain(`쓰던 내용 ${id}`);
  await expect.poll(stored).toContain("leftAt");

  await submitLogin(page, email, "password123!");
  await expect(page).toHaveURL(/\/today/);
  await go(page, "/memos");
  await expect(page.getByRole("region", { name: "임시 저장" })).toContainText(`쓰던 내용 ${id}`);
  expect(await stored()).not.toContain("leftAt");

  // 다시 끝난 세션으로 만든 뒤 로그아웃하고, 이번에는 다른 사용자가 로그인한다
  await db.user.update({ where: { id: userId }, data: { sessionVersion: { increment: 1 } } });
  await logout(page);
  expect(await stored()).toContain(`쓰던 내용 ${id}`);
  await submitLogin(page, email2, "password123!");
  await expect(page).toHaveURL(/\/today/);
  await expect.poll(stored).toBeNull();
});

test("끝난 세션으로 초대 링크를 열어도 로그인하면 초대로 돌아온다", async ({ page, browser }) => {
  const id = uid();
  const email = `i${id}@e2e.test`;
  await signup(page, `초대${id}`, email);
  const code = makeInviteCode(randomBytes);
  const company = await db.company.create({ data: { name: `회사${id}`, inviteCode: code, inviteExpiresAt: new Date(Date.now() + 86_400_000) } });
  const other = await otherDevice(browser, email);
  const { id: userId } = await db.user.update({ where: { email }, data: { sessionVersion: { increment: 1 } } });
  await go(other, `/join/${code}`);
  await expect(other).toHaveURL(new RegExp(`/join/${code}$`));
  await other.getByRole("link", { name: "로그인하고 합류" }).click();
  await expect(other).toHaveURL(/\/login\?next=/);
  await submitLogin(other, email, "password123!");
  await expect(other).toHaveURL(new RegExp(`/join/${code}$`));
  await db.user.delete({ where: { id: userId } });
  await db.company.delete({ where: { id: company.id } });
});
