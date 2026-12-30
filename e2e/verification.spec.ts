import { expect, test } from "@playwright/test";
import { go, readCode, requestCode, signup, signupField, uid } from "./helpers";

test("가입 이메일 인증: 틀린 번호 · 중복 이메일 · 인증 전 가입 불가", async ({ page }) => {
  const id = uid();
  const email = `v${id}@e2e.test`;
  await go(page, "/signup?type=personal");
  await signupField(page, "아이디").fill(`user_${id}`);
  await page.getByRole("button", { name: "중복 확인" }).click();
  await expect(page.getByText("사용할 수 있는 아이디입니다.")).toBeVisible();
  await signupField(page, "비밀번호").fill("password123!");
  await page.getByLabel("비밀번호 확인").fill("password123!");
  await page.getByLabel("이름").fill(`인증${id}`);

  // 인증 전에는 가입 불가
  await expect(page.getByRole("button", { name: "가입완료" })).toBeDisabled();

  await requestCode(page, email);
  const real = await readCode(email);
  const wrong = real === "000000" ? "111111" : "000000";

  // 틀린 번호
  await signupField(page, "인증번호").fill(wrong);
  await page.getByRole("button", { name: "확인", exact: true }).click();
  await expect(page.getByText(/인증번호가 올바르지 않습니다. \(남은 시도 4회\)/)).toBeVisible();
  // 재발송 쿨다운
  await expect(page.getByRole("button", { name: /다시 받기 \(\d+초\)/ })).toBeDisabled();

  // 맞는 번호 → 가입
  await signupField(page, "인증번호").fill(real);
  await page.getByRole("button", { name: "확인", exact: true }).click();
  await expect(page.getByText("이메일 인증이 완료되었습니다.")).toBeVisible();
  await page.getByRole("button", { name: "가입완료" }).click();
  await expect(page).toHaveURL(/\/today/);
  await expect(page.getByRole("status").filter({ hasText: "회원가입이 완료되었습니다" })).toBeVisible();

  // 같은 아이디는 중복 확인에서 걸린다
  const other = await (await page.context().browser()!.newContext()).newPage();
  await go(other, "/signup?type=personal");
  await signupField(other, "아이디").fill(`user_${id}`);
  await other.getByRole("button", { name: "중복 확인" }).click();
  await expect(other.getByText("이미 사용 중인 아이디입니다.")).toBeVisible();

  // 같은 이메일로 다시 가입 시도
  await other.getByLabel("이메일 주소").fill(email);
  await other.getByRole("button", { name: "인증번호 받기" }).click();
  await expect(other.getByText("이미 가입된 이메일입니다.")).toBeVisible();
});

test("가입 유형 선택 → 정보 입력 → 뒤로 가기 → 다시 선택", async ({ page }) => {
  const personal = page.getByRole("button", { name: /^개인/ });
  const company = page.getByRole("button", { name: /^회사/ });
  await go(page, "/signup");
  await expect(personal).toBeVisible();
  await expect(company).toBeVisible();
  await expect(page.locator("#su-id")).toHaveCount(0);

  // 키보드로 개인 선택 → 입력 화면 (회사 이름 칸 없음)
  await personal.press("Enter");
  await expect(page).toHaveURL(/\/signup\?type=personal$/);
  await expect(page.getByText("가입 유형: 개인")).toBeVisible();
  await expect(page.locator("#su-company")).toHaveCount(0);
  await page.locator("#su-name").fill("홍길동");

  // 뒤로 가기 → 유형 선택
  await page.goBack();
  await expect(company).toBeVisible();
  await expect(page.locator("#su-id")).toHaveCount(0);

  // 회사 선택 → 회사 이름 칸이 보이고, 적어 둔 값은 남아 있다
  await company.press("Space");
  await expect(page).toHaveURL(/\/signup\?type=company$/);
  await expect(page.locator("#su-company")).toBeVisible();
  await expect(page.locator("#su-name")).toHaveValue("홍길동");

  // 새로고침해도 단계 유지, "가입 유형 변경"으로 다시 선택
  await page.reload();
  await expect(page.locator("#su-company")).toBeVisible();
  await page.waitForLoadState("networkidle");
  await page.getByRole("button", { name: "가입 유형 변경" }).click();
  await expect(personal).toBeVisible();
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

const isSession = (c: { name: string }) => c.name.includes("authjs.session-token");

test("로그아웃 뒤 늦게 온 응답이 세션 쿠키를 되살려도 로그아웃 상태를 지킨다", async ({ page, context }) => {
  const id = uid();
  await signup(page, `되살림${id}`, `r${id}@e2e.test`);
  // 로그아웃 전에 출발한 요청의 응답이 심을 쿠키
  const late = (await context.cookies()).filter(isSession);
  expect(late.length).toBeGreaterThan(0);
  await go(page, "/logout");
  await expect(page).toHaveURL(/\/login/);

  await context.addCookies(late);
  await go(page, "/today");
  await expect(page).toHaveURL(/\/login/);
  await expect(page.getByLabel("아이디 또는 이메일")).toBeVisible();
  expect((await context.cookies()).filter(isSession)).toEqual([]);

  // 같은 계정으로 다시 로그인하면 정상으로 쓴다
  await page.getByLabel("아이디 또는 이메일").fill(`ur${id}`);
  await page.getByLabel("비밀번호").fill("password123!");
  await page.getByRole("button", { name: "로그인" }).click();
  await expect(page).toHaveURL(/\/today/);
  await page.reload();
  await expect(page).toHaveURL(/\/today/);
});

test("새로고침 없이 앱 안에서 이동해도 세션이 연장된다", async ({ page, context }) => {
  const id = uid();
  await signup(page, `연장${id}`, `x${id}@e2e.test`);
  await page.waitForLoadState("networkidle");
  // 만료가 얼마 남지 않은 것처럼 바꾼다
  const soon = Math.floor(Date.now() / 1000) + 3600;
  await context.addCookies((await context.cookies()).filter(isSession).map((c) => ({ ...c, expires: soon })));
  let documents = 0;
  page.on("request", (r) => r.isNavigationRequest() && documents++);
  await page.getByRole("link", { name: "메모", exact: true }).first().click();
  await expect(page).toHaveURL(/\/memos/);
  await expect.poll(async () => (await context.cookies()).find(isSession)?.expires ?? 0).toBeGreaterThan(soon + 86400);
  expect(documents).toBe(0);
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
  await expect(page.getByLabel("이메일 (로그인 ID)")).toHaveValue(next);
});
