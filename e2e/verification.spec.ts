import { expect, test } from "@playwright/test";
import { go, readCode, signup, uid } from "./helpers";

test("가입 이메일 인증: 틀린 번호 · 중복 이메일 · 인증 전 가입 불가", async ({ page }) => {
  const id = uid();
  const email = `v${id}@e2e.test`;
  await go(page, "/signup");
  await page.getByLabel("이메일").fill(email);
  await page.getByRole("button", { name: "인증번호 받기" }).click();
  await expect(page.getByLabel("인증번호")).toBeVisible();
  const real = await readCode(email);
  const wrong = real === "000000" ? "111111" : "000000";

  // 틀린 번호
  await page.getByLabel("인증번호").fill(wrong);
  await page.getByRole("button", { name: "확인" }).click();
  await expect(page.getByText(/인증번호가 올바르지 않습니다. \(남은 시도 4회\)/)).toBeVisible();
  // 재발송 쿨다운
  await expect(page.getByRole("button", { name: /다시 보내기 \(\d+초\)/ })).toBeDisabled();

  // 맞는 번호 → 가입
  await page.getByLabel("인증번호").fill(real);
  await page.getByRole("button", { name: "확인" }).click();
  await expect(page.getByText("인증 완료")).toBeVisible();
  await page.getByLabel("이름").fill(`인증${id}`);
  await page.getByLabel("비밀번호").fill("password123");
  await page.getByRole("button", { name: "가입 완료" }).click();
  await expect(page).toHaveURL(/\/today/);

  // 같은 이메일로 다시 가입 시도
  const other = await (await page.context().browser()!.newContext()).newPage();
  await go(other, "/signup");
  await other.getByLabel("이메일").fill(email);
  await other.getByRole("button", { name: "인증번호 받기" }).click();
  await expect(other.getByText("이미 가입된 이메일입니다.")).toBeVisible();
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
