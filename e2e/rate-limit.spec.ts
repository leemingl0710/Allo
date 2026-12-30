import { expect, test } from "@playwright/test";
import { go, signup, submitLogin, uid } from "./helpers";

// 개발용 메일함에서는 localhost 요청에 IP 제한을 걸지 않으므로, 다른 곳에서 온 요청처럼 보이게 헤더를 넣는다.
// (문서용 주소 대역 2001:db8::/32에서 실행마다 다른 /64를 골라 이전 실행의 기록과 섞이지 않게 한다)
const randomIp = () => `2001:db8:${[0, 0].map(() => Math.floor(Math.random() * 0xffff).toString(16)).join(":")}::1`;

test("주소를 바꿔 가며 가입 인증번호를 요청하면 IP 제한에 걸린다", async ({ browser }) => {
  const id = uid();
  const page = await (await browser.newContext({ extraHTTPHeaders: { "x-forwarded-for": randomIp() } })).newPage();
  await go(page, "/signup?type=personal");
  const limited = page.getByText(/요청이 너무 많습니다\. \d+분 후에 다시 시도해 주세요\./);
  for (let i = 1; i <= 11; i++) {
    await page.getByLabel("이메일 주소").fill(`r${i}${id}@e2e.test`);
    const done = page.waitForResponse((r) => r.request().method() === "POST");
    await page.getByRole("button", { name: "인증번호 받기" }).click();
    await done;
    if (i <= 10) await expect(page.getByRole("button", { name: /다시 받기/ })).toBeVisible();
  }
  await expect(limited).toBeVisible();

  // 다른 IP에서는 바로 요청할 수 있다
  const other = await (await browser.newContext({ extraHTTPHeaders: { "x-forwarded-for": randomIp() } })).newPage();
  await go(other, "/signup?type=personal");
  await other.getByLabel("이메일 주소").fill(`other${id}@e2e.test`);
  await other.getByRole("button", { name: "인증번호 받기" }).click();
  await expect(other.getByRole("button", { name: /다시 받기/ })).toBeVisible();
});

test("이메일 변경 인증번호는 사용자별로 제한된다", async ({ page }) => {
  const id = uid();
  await signup(page, `제한${id}`, `q${id}@e2e.test`);
  await go(page, "/settings");
  for (let i = 1; i <= 6; i++) {
    await page.getByLabel("이메일 (로그인 ID)").fill(`q${i}${id}@e2e.test`);
    await page.getByRole("button", { name: "인증번호 받기" }).click();
    if (i <= 5) await expect(page.getByLabel("이메일 변경 인증번호")).toBeVisible();
  }
  await expect(page.getByText(/요청이 너무 많습니다\. \d+분 후에 다시 시도해 주세요\./)).toBeVisible();
  await expect(page.getByLabel("이메일 변경 인증번호")).toBeHidden();
});

test("로그인은 계정별로 시도 횟수를 제한하고 기다릴 시간을 알린다", async ({ page, browser }) => {
  const id = uid();
  await signup(page, `로그인${id}`, `t${id}@e2e.test`);
  const other = await (await browser.newContext()).newPage();
  await go(other, "/login");
  const wrong = other.getByText("아이디(이메일) 또는 비밀번호가 올바르지 않습니다.");
  // 아이디로 시도하든 이메일로 시도하든 같은 계정으로 센다
  for (let i = 1; i <= 10; i++) {
    await submitLogin(other, i % 2 ? `t${id}@e2e.test` : `ut${id}`, "wrong-password");
    await expect(wrong).toBeVisible();
    // 응답이 화면에 반영되면 입력칸이 비워진다. 그 전에 다음 값을 넣으면 함께 지워진다
    await expect(other.getByLabel("아이디 또는 이메일")).toHaveValue("");
  }
  await submitLogin(other, `t${id}@e2e.test`, "password123!");
  await expect(other.getByText(/로그인 시도가 너무 많습니다\. \d+분 후에 다시 시도해 주세요\./)).toBeVisible();
  // 이미 로그인한 화면은 그대로 쓴다
  await page.reload();
  await expect(page).toHaveURL(/\/today/);
});

test("비밀번호 변경의 현재 비밀번호 확인은 사용자별로 제한된다", async ({ page }) => {
  const id = uid();
  await signup(page, `확인${id}`, `p${id}@e2e.test`);
  await go(page, "/settings");
  await page.getByLabel("새 비밀번호", { exact: false }).first().fill("newpassword1!");
  await page.getByLabel("새 비밀번호 확인").fill("newpassword1!");
  for (let i = 1; i <= 11; i++) {
    await page.getByLabel("현재 비밀번호").fill(`wrong-${i}`);
    const done = page.waitForResponse((r) => r.request().method() === "POST");
    await page.getByRole("button", { name: "비밀번호 변경" }).click();
    await done;
  }
  await expect(page.getByText(/비밀번호를 여러 번 잘못 입력했습니다\. \d+분 후에 다시 시도해 주세요\./)).toBeVisible();
});
