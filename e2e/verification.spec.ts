import { expect, test, type Page } from "@playwright/test";
import { db } from "./db";
import { go, lastSubject, logout, readCode, requestCode, signup, signupField, uid } from "./helpers";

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
  await logout(page);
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
  await logout(page);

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

test("다른 계정으로 로그인했다 로그아웃한 뒤에도 먼저 로그아웃한 세션은 되살아나지 않는다", async ({ page, context }) => {
  const id = uid();
  await signup(page, `먼저${id}`, `f${id}@e2e.test`);
  const late = (await context.cookies()).filter(isSession);
  await logout(page);
  await signup(page, `나중${id}`, `g${id}@e2e.test`);
  await logout(page);

  await context.addCookies(late);
  await go(page, "/today");
  await expect(page).toHaveURL(/\/login/);
  expect((await context.cookies()).filter(isSession)).toEqual([]);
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

/** nth번째 POST(1: 인증번호 요청, 2: 첫 발송 결과 확인)를 붙잡아 두고, 그 전에 before를 실행한다 */
async function holdPost(page: Page, nth: number, before: () => Promise<unknown>) {
  let posts = 0;
  await page.route("**/*", async (route) => {
    if (route.request().method() !== "POST" || ++posts !== nth) return route.fallback();
    await before();
    await route.fallback();
  });
}

const holdSendStatus = (page: Page, before: () => Promise<unknown>) => holdPost(page, 2, before);

const MISSING = "요청한 인증번호를 더 이상 쓸 수 없습니다. 인증번호를 다시 요청해 주세요.";

test("발송 기록이 없으면 가입·설정 화면에서 다시 요청하라고 안내한다", async ({ page, browser }) => {
  const id = uid();
  const other = await (await browser.newContext()).newPage();
  const email = `n${id}@e2e.test`;
  await go(other, "/signup");
  await other.getByRole("button", { name: /개인/ }).click();
  await holdSendStatus(other, () => db.emailVerification.deleteMany({ where: { email } }));
  await requestCode(other, email);
  await expect(other.getByText(MISSING)).toBeVisible();
  await expect(other.getByRole("button", { name: "인증번호 다시 받기" })).toBeEnabled();

  await signup(page, `기록${id}`, `m${id}@e2e.test`);
  await go(page, "/settings");
  const next = `m2${id}@e2e.test`;
  await holdSendStatus(page, () => db.emailVerification.deleteMany({ where: { email: next } }));
  await page.getByLabel("이메일 (로그인 ID)").fill(next);
  await page.getByRole("button", { name: "인증번호 받기" }).click();
  await expect(page.getByRole("status").filter({ hasText: MISSING })).toBeVisible();
});

test("설정에서 인증번호를 요청한 뒤 이메일을 바꾸면 이전 주소의 발송 결과를 알리지 않는다", async ({ page }) => {
  const id = uid();
  await signup(page, `주소${id}`, `a${id}@e2e.test`);
  await go(page, "/settings");
  // 떴다 사라지는 안내까지 순서대로 모은다
  await page.evaluate(() => {
    const w = window as unknown as { toasts: string[] };
    w.toasts = [];
    window.addEventListener("allo:toast", (e) => w.toasts.push((e as CustomEvent<{ message: string }>).detail.message));
  });
  const toasts = () => page.evaluate(() => (window as unknown as { toasts: string[] }).toasts);
  const field = page.getByLabel("이메일 (로그인 ID)");
  const request = page.getByRole("button", { name: "인증번호 받기" });

  // 첫 주소의 발송 결과가 오기 전에 주소를 바꾼다
  const next = `a3${id}@e2e.test`;
  await holdSendStatus(page, () => field.fill(next));
  await field.fill(`a2${id}@e2e.test`);
  await request.click();
  await expect(field).toHaveValue(next);
  await page.waitForLoadState("networkidle");

  await request.click();
  await expect.poll(async () => (await toasts()).at(-1)).toBe("새 이메일로 인증번호를 보냈습니다.");
  const sending = "새 이메일로 인증번호를 보내는 중입니다…";
  await expect.poll(toasts).toEqual([sending, sending, "새 이메일로 인증번호를 보냈습니다."]);
});

test("설정에서 이메일을 고쳤다가 되돌리면 발송 실패를 그대로 알린다", async ({ page }) => {
  const id = uid();
  await signup(page, `되돌림${id}`, `b${id}@e2e.test`);
  const field = page.getByLabel("이메일 (로그인 ID)");
  const failed = page.getByRole("status").filter({ hasText: "인증 메일을 보내지 못했습니다." });
  const fail = (email: string) => db.emailVerification.updateMany({ where: { email }, data: { sentAt: null, sendFailedAt: new Date() } });
  /** 한 글자를 썼다 지운다 */
  const typo = async () => {
    await field.press("End");
    await field.press("x");
    await field.press("Backspace");
  };

  // 요청하는 사이와 결과를 기다리는 사이에 고쳤다 되돌린다
  await go(page, "/settings");
  const first = `b2${id}@e2e.test`;
  await holdPost(page, 1, typo);
  await holdSendStatus(page, async () => {
    await typo();
    await fail(first);
  });
  await field.fill(first);
  await page.getByRole("button", { name: "인증번호 받기" }).click();
  await expect(failed).toBeVisible();

  // 고치는 도중에 결과가 나오면 되돌렸을 때 알린다 (대소문자·공백만 다르면 같은 주소)
  await page.unrouteAll();
  await go(page, "/settings");
  const second = `b3${id}@e2e.test`;
  let checked: Promise<unknown> | undefined;
  await holdSendStatus(page, async () => {
    await field.press("End");
    await field.press("x");
    await fail(second);
    checked = page.waitForResponse((r) => r.request().method() === "POST");
  });
  await field.fill(second);
  await page.getByRole("button", { name: "인증번호 받기" }).click();
  await expect(field).toHaveValue(`${second}x`);
  await expect.poll(() => checked).toBeTruthy();
  await expect(failed).toHaveCount(0);
  // 다른 주소를 치다가 보낸 주소를 잠깐 지나가는 동안에는 알리지 않는다
  await page.evaluate(() => {
    const w = window as unknown as { toasts: number };
    w.toasts = 0;
    window.addEventListener("allo:toast", () => w.toasts++);
  });
  const toasts = () => page.evaluate(() => (window as unknown as { toasts: number }).toasts);
  await field.press("Backspace");
  await field.press("y");
  await expect(field).toHaveValue(`${second}y`);
  expect(await toasts()).toBe(0);
  await field.fill(second.toUpperCase());
  await expect(failed).toBeVisible();
  expect(await toasts()).toBe(1);
});

test("설정에서 다시 요청이 거절되어도 먼저 보낸 메일의 결과는 알린다", async ({ page }) => {
  const id = uid();
  await signup(page, `거절${id}`, `j${id}@e2e.test`);
  await go(page, "/settings");
  const next = `j2${id}@e2e.test`;
  const again = page.getByRole("button", { name: "인증번호 다시 받기" });
  // 첫 발송 결과를 기다리는 사이 다시 요청해 대기 시간 안내를 받고, 그 뒤 첫 발송이 실패로 끝난다
  await holdSendStatus(page, async () => {
    await again.click();
    await db.emailVerification.updateMany({ where: { email: next }, data: { sentAt: null, sendFailedAt: null } });
  });
  await page.getByLabel("이메일 (로그인 ID)").fill(next);
  await page.getByRole("button", { name: "인증번호 받기" }).click();
  await expect(page.getByRole("status").filter({ hasText: /초 후에 다시 요청할 수 있습니다/ })).toBeVisible();
  await db.emailVerification.updateMany({ where: { email: next }, data: { sentAt: null, sendFailedAt: new Date() } });
  await expect(page.getByRole("status").filter({ hasText: "인증 메일을 보내지 못했습니다." })).toBeVisible();
});

test("설정에서 메일이 갔는지 알 수 없으면 기다렸다 다시 요청하라고 알리고, 온 번호는 쓸 수 있다", async ({ page }) => {
  const id = uid();
  await signup(page, `불확실${id}`, `k${id}@e2e.test`);
  await go(page, "/settings");
  const next = `k2${id}@e2e.test`;
  const status = page.getByRole("status");
  await holdSendStatus(page, async () => {
    await readCode(next); // 발송이 끝난 뒤에 바꿔야 서버가 덮어쓰지 않는다
    await expect.poll(async () => (await db.emailVerification.findFirst({ where: { email: next } }))?.sentAt).toBeTruthy();
    await db.emailVerification.updateMany({ where: { email: next }, data: { sendFailedAt: new Date() } });
  });
  await page.getByLabel("이메일 (로그인 ID)").fill(next);
  await page.getByRole("button", { name: "인증번호 받기" }).click();
  await expect(status.filter({ hasText: "메일이 보내졌는지 확인하지 못했습니다. 메일이 오지 않았다면 잠시 후 다시 요청해 주세요." })).toBeVisible();
  // 확실한 실패(10초)와 달리 60초를 기다리게 한다
  await page.getByRole("button", { name: "인증번호 다시 받기" }).click();
  await expect(status.filter({ hasText: /^[1-6]\d초 후에 다시 요청할 수 있습니다/ })).toBeVisible();
  await page.getByLabel("이메일 변경 인증번호").fill(await readCode(next));
  await page.getByLabel("이메일 변경 현재 비밀번호").fill("password123!");
  await page.getByRole("button", { name: "저장" }).first().click();
  await expect(page.getByText("개인정보를 수정했습니다.")).toBeVisible();
});

test("이메일 변경은 새 주소 인증과 현재 비밀번호가 필요하고, 이전 주소로 안내를 보낸다", async ({ page }) => {
  const id = uid();
  await signup(page, `변경${id}`, `c${id}@e2e.test`);
  await go(page, "/settings");
  const next = `c2${id}@e2e.test`;
  await page.getByLabel("이메일 (로그인 ID)").fill(next);
  await expect(page.getByRole("button", { name: "저장" }).first()).toBeDisabled();
  await page.getByRole("button", { name: "인증번호 받기" }).click();
  await page.getByLabel("이메일 변경 인증번호").fill(await readCode(next));
  const save = page.getByRole("button", { name: "저장" }).first();
  await expect(save).toBeDisabled();
  await page.getByLabel("이메일 변경 현재 비밀번호").fill("wrong-password");
  await save.click();
  await expect(page.getByText("현재 비밀번호가 올바르지 않습니다.")).toBeVisible();
  await page.getByLabel("이메일 변경 현재 비밀번호").fill("password123!");
  await save.click();
  await expect(page.getByText("개인정보를 수정했습니다.")).toBeVisible();
  await page.reload();
  await expect(page.getByLabel("이메일 (로그인 ID)")).toHaveValue(next);
  await expect.poll(() => lastSubject(`c${id}@e2e.test`)).toBe("[Allo] 계정 이메일이 바뀌었습니다");
});
