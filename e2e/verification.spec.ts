import { expect, test } from "@playwright/test";
import { go, readCode, requestCode, signup, uid } from "./helpers";

test("가입 이메일 인증: 틀린 번호 · 중복 이메일 · 인증 전 가입 불가", async ({ page }) => {
  const id = uid();
  const email = `v${id}@e2e.test`;
  await go(page, "/signup");
  await page.getByLabel("아이디", { exact: true }).fill(`user_${id}`);
  await page.getByRole("button", { name: "중복 확인" }).click();
  await expect(page.getByText("사용할 수 있는 아이디입니다.")).toBeVisible();
  await page.getByLabel("비밀번호", { exact: true }).fill("password123!");
  await page.getByLabel("비밀번호 확인").fill("password123!");
  await page.getByLabel("이름").fill(`인증${id}`);

  // 인증 전에는 가입 불가
  await expect(page.getByRole("button", { name: "가입완료" })).toBeDisabled();

  await requestCode(page, email);
  const real = await readCode(email);
  const wrong = real === "000000" ? "111111" : "000000";

  // 틀린 번호
  await page.getByLabel("인증번호", { exact: true }).fill(wrong);
  await page.getByRole("button", { name: "확인", exact: true }).click();
  await expect(page.getByText(/인증번호가 올바르지 않습니다. \(남은 시도 4회\)/)).toBeVisible();
  // 재발송 쿨다운
  await expect(page.getByRole("button", { name: /다시 받기 \(\d+초\)/ })).toBeDisabled();

  // 맞는 번호 → 가입
  await page.getByLabel("인증번호", { exact: true }).fill(real);
  await page.getByRole("button", { name: "확인", exact: true }).click();
  await expect(page.getByText("이메일 인증이 완료되었습니다.")).toBeVisible();
  await page.getByRole("button", { name: "가입완료" }).click();
  await expect(page).toHaveURL(/\/today/);
  await expect(page.getByRole("status").filter({ hasText: "회원가입이 완료되었습니다" })).toBeVisible();

  // 같은 아이디는 중복 확인에서 걸린다
  const other = await (await page.context().browser()!.newContext()).newPage();
  await go(other, "/signup");
  await other.getByLabel("아이디", { exact: true }).fill(`user_${id}`);
  await other.getByRole("button", { name: "중복 확인" }).click();
  await expect(other.getByText("이미 사용 중인 아이디입니다.")).toBeVisible();

  // 같은 이메일로 다시 가입 시도
  await other.getByLabel("이메일 주소").fill(email);
  await other.getByRole("button", { name: "인증번호 받기" }).click();
  await expect(other.getByText("이미 가입된 이메일입니다.")).toBeVisible();
});

test("아이디로 로그인", async ({ page }) => {
  const id = uid();
  await signup(page, `아이디${id}`, `l${id}@e2e.test`);
  await go(page, "/logout");
  await go(page, "/login");
  await page.getByLabel("아이디 또는 이메일").fill(`ul${id}`);
  await page.getByLabel("비밀번호").fill("password123!");
  await page.getByRole("button", { name: "로그인" }).click();
  await expect(page).toHaveURL(/\/today/);
});

test("이메일 변경은 새 주소 인증 필요", async ({ page }) => {
  const id = uid();
  await signup(page, `변경${id}`, `c${id}@e2e.test`);
  await go(page, "/settings");
  const next = `c2${id}@e2e.test`;
  await page.getByLabel("이메일 (로그인 ID)").fill(next);
  await expect(page.getByRole("button", { name: "저장" }).first()).toBeDisabled();
  await page.getByRole("button", { name: "인증번호 받기" }).click();
  await page.getByLabel("이메일 변경 인증번호").fill(await readCode(next));
  await page.getByRole("button", { name: "저장" }).first().click();
  await expect(page.getByText("개인정보를 수정했습니다.")).toBeVisible();
  await page.reload();
  await expect(page.getByText(next).first()).toBeVisible();
});
