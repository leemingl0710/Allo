import { expect, test } from "@playwright/test";
import { go, signup, uid } from "./helpers";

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
