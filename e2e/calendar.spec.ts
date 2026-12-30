import { expect, test, type Page } from "@playwright/test";
import { db } from "./db";
import { createProject, go, signup, uid } from "./helpers";

test.afterAll(() => db.$disconnect());

/** 월 화면에서 일정을 끌어다 놓을, 오늘과 겹치지 않는 칸 (15일 전이면 넷째 줄, 뒤면 둘째 줄) */
const freeCell = () => (new Date(Date.now() + 9 * 3_600_000).getUTCDate() < 15 ? 22 : 8);

/** 이번 달 달력에서 날짜 칸 (항상 보이는 10~20일만 쓴다) */
const cell = (page: Page, day: number) => {
  const month = new Date(Date.now() + 9 * 3_600_000).toISOString().slice(0, 7);
  return page.locator(`.fc-daygrid-day[data-date="${month}-${String(day).padStart(2, "0")}"]`);
};
const dayValue = (day: number) => `${new Date(Date.now() + 9 * 3_600_000).toISOString().slice(0, 7)}-${String(day).padStart(2, "0")}`;

/** 달력 조회(GET /api/calendar)와 서버 액션 요청 수 */
function countRequests(page: Page) {
  const seen = { calendar: 0, action: 0 };
  page.on("request", (r) => {
    if (r.url().includes("/api/calendar?")) seen.calendar++;
    if (r.headers()["next-action"]) seen.action++;
  });
  return seen;
}

/** 요소 from의 가운데(또는 오른쪽 끝)를 잡아 날짜 칸 to로 끈다 */
async function drag(page: Page, from: { x: number; y: number }, to: ReturnType<typeof cell>) {
  const b = (await to.boundingBox())!;
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(from.x + 8, from.y + 4, { steps: 3 });
  await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2, { steps: 12 });
  await page.mouse.up();
}

test("달력: 한 번만 불러오고, 저장했을 때만 다시 부르며, 등록·수정·옮기기·늘리기가 다른 화면에도 반영된다", async ({ page }) => {
  test.setTimeout(120_000);
  const id = uid();
  await signup(page, `달력${id}`, `cal${id}@e2e.test`);
  await go(page, "/memos");
  await page.getByRole("complementary").getByRole("link", { name: "달력" }).click();
  await expect(page.locator(".fc-daygrid-day").first()).toBeVisible();
  await page.waitForLoadState("networkidle");

  // 저장된 필터가 있어도 첫 진입은 한 번
  await page.getByRole("button", { name: "개인", exact: true }).click();
  await page.waitForLoadState("networkidle");
  const seen = countRequests(page);
  await go(page, "/calendar");
  await expect(page.getByRole("button", { name: "개인", exact: true })).toHaveAttribute("aria-pressed", "true");
  expect(seen).toEqual({ calendar: 1, action: 1 }); // 액션 하나는 연차 미리보기 내역
  await page.getByRole("button", { name: "전체", exact: true }).click();
  await page.waitForLoadState("networkidle");
  expect(seen.calendar).toBe(2);

  // 색상 기준·공휴일 표시는 받아 둔 응답으로 다시 그린다
  await page.getByLabel("색상 기준").selectOption("status");
  await page.getByLabel("공휴일").uncheck();
  await page.getByLabel("공휴일").check();
  // 창을 열었다 취소하면 아무것도 부르지 않는다
  await page.getByRole("button", { name: "일정 등록" }).click();
  await expect(page.getByRole("dialog")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toBeHidden();
  await page.waitForLoadState("networkidle");
  expect(seen).toEqual({ calendar: 2, action: 1 });

  // 상단 버튼으로 등록 → 액션 1번 + 달력 1번
  await page.getByRole("button", { name: "일정 등록" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("제목").fill(`회의${id}`);
  await dialog.getByLabel("종일").check();
  await dialog.getByRole("textbox", { name: "시작" }).fill(dayValue(12));
  await dialog.getByLabel("종료일").fill(dayValue(12));
  await dialog.getByRole("button", { name: "추가", exact: true }).last().click();
  const event = page.locator(".fc-event", { hasText: `회의${id}` });
  await expect(cell(page, 12).locator(event)).toBeVisible();
  await page.waitForLoadState("networkidle");
  expect(seen).toEqual({ calendar: 3, action: 2 });

  // 달력에서 열어 수정
  await expect(dialog).toBeHidden(); // 닫히는 움직임이 끝날 때까지
  await event.click();
  await dialog.getByLabel("제목").fill(`수정${id}`);
  await dialog.getByRole("button", { name: "저장" }).click();
  const edited = page.locator(".fc-event", { hasText: `수정${id}` });
  await expect(edited).toBeVisible();
  await expect(event).toHaveCount(0);
  await expect(dialog).toBeHidden();

  // 끌어서 옮기기 → 새로 열어도 그대로
  const box = (await edited.boundingBox())!;
  const moved = page.waitForResponse((r) => r.url().includes("/api/calendar?"));
  await drag(page, { x: box.x + box.width / 2, y: box.y + box.height / 2 }, cell(page, 14));
  await moved;
  await go(page, "/calendar");
  await expect(cell(page, 14).locator(edited)).toBeVisible();

  // 오른쪽 끝을 끌어 하루 늘리기
  await edited.hover();
  const h = (await edited.locator(".fc-event-resizer-end").boundingBox())!;
  const resized = page.waitForResponse((r) => r.url().includes("/api/calendar?"));
  // 14일이 토요일이면 다음 날이 다음 줄이지만 끄는 데는 문제없다
  await drag(page, { x: h.x + h.width / 2, y: h.y + h.height / 2 }, cell(page, 15));
  await resized;
  await page.reload();
  await page.waitForLoadState("networkidle");
  await edited.first().click();
  await expect(dialog.getByRole("textbox", { name: "시작" })).toHaveValue(dayValue(14));
  await expect(dialog.getByLabel("종료일")).toHaveValue(dayValue(15));

  // 삭제
  await dialog.getByRole("button", { name: "삭제", exact: true }).click();
  await expect(edited).toHaveCount(0);
});

test("달력에서 바꾼 일정은 뒤로 가기로 되살린 화면에도 반영된다", async ({ page }) => {
  const id = uid();
  await signup(page, `뒤로${id}`, `bk${id}@e2e.test`);
  await go(page, "/today");
  await expect(page.getByText("오늘 일정이 없습니다.")).toBeVisible();
  // 달력까지 두 번 옮겨 두고, 나중에 뒤로를 연달아 두 번 누른다 (첫 새로고침이 버려져도 다시 받아야 한다)
  await page.getByRole("complementary").getByRole("link", { name: "메모" }).click();
  await expect(page.getByRole("heading", { name: "메모" })).toBeVisible();
  await page.getByRole("complementary").getByRole("link", { name: "달력" }).click();
  await expect(page.locator(".fc-daygrid-day").first()).toBeVisible();
  await page.waitForLoadState("networkidle");
  await page.getByRole("button", { name: "일정 등록" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("제목").fill(`오늘일정${id}`);
  await dialog.getByLabel("종일").check();
  const today = new Date(Date.now() + 9 * 3_600_000).toISOString().slice(0, 10);
  await dialog.getByRole("textbox", { name: "시작" }).fill(today);
  await dialog.getByLabel("종료일").fill(today);
  await dialog.getByRole("button", { name: "추가", exact: true }).last().click();
  await expect(page.locator(".fc-event", { hasText: `오늘일정${id}` })).toBeVisible();
  await page.evaluate(() => {
    history.back();
    setTimeout(() => history.back(), 30);
  });
  await expect(page).toHaveURL(/\/today/);
  await expect(page.getByText(`오늘일정${id}`)).toBeVisible();
});

test("달력: 저장이 끝나기 전에 떠나도 옮긴 화면에 반영되고, 거절되면 달력을 다시 불러온다", async ({ page }) => {
  const id = uid();
  await signup(page, `떠남${id}`, `lv${id}@e2e.test`);
  await go(page, "/today");
  await page.getByRole("complementary").getByRole("link", { name: "달력" }).click();
  await expect(page.locator(".fc-daygrid-day").first()).toBeVisible();
  await page.waitForLoadState("networkidle");
  await page.getByRole("button", { name: "일정 등록" }).click();
  const dialog = page.getByRole("dialog");
  const today = new Date(Date.now() + 9 * 3_600_000).toISOString().slice(0, 10);
  await dialog.getByLabel("제목").fill(`떠난일정${id}`);
  await dialog.getByLabel("종일").check();
  await dialog.getByRole("textbox", { name: "시작" }).fill(today);
  await dialog.getByLabel("종료일").fill(today);
  let release = () => {};
  const held = new Promise<void>((r) => (release = r));
  await page.route("**/calendar", async (route) => {
    if (route.request().method() === "POST") await held;
    await route.continue();
  });
  await dialog.getByRole("button", { name: "추가", exact: true }).last().click();
  await page.goBack();
  await expect(page).toHaveURL(/\/today/);
  await expect(page.getByText("오늘 일정이 없습니다.")).toBeVisible();
  release();
  await expect(page.getByText(`떠난일정${id}`)).toBeVisible();

  // 달력에서 저장하는 사이 떠났다가 돌아와도 저장한 내용이 보인다
  await page.unroute("**/calendar");
  await go(page, "/calendar");
  const held2 = new Promise<void>((r) => (release = r));
  await page.route("**/calendar", async (route) => {
    if (route.request().method() === "POST" && route.request().postData()?.includes("고친일정")) await held2;
    await route.continue();
  });
  await page.locator(".fc-event", { hasText: `떠난일정${id}` }).click();
  await expect(dialog.getByRole("button", { name: "저장" })).toBeEnabled();
  await dialog.getByLabel("제목").fill(`고친일정${id}`);
  await dialog.getByRole("button", { name: "저장" }).click();
  await page.keyboard.press("Escape");
  const side = page.getByRole("complementary");
  await side.getByRole("link", { name: "오늘" }).evaluate((a: HTMLElement) => a.click());
  await expect(page).toHaveURL(/\/today/);
  await side.getByRole("link", { name: "달력" }).click();
  await expect(page.locator(".fc-event", { hasText: `떠난일정${id}` })).toBeVisible();
  release();
  await expect(page.locator(".fc-event", { hasText: `고친일정${id}` })).toBeVisible();
  await page.unroute("**/calendar");
  await db.event.updateMany({ where: { title: `고친일정${id}` }, data: { title: `떠난일정${id}` } });

  // 그사이 다른 곳에서 지운 일정을 저장하면 거절되고, 달력에서도 사라진다
  await go(page, "/calendar");
  const event = page.locator(".fc-event", { hasText: `떠난일정${id}` });
  await event.click();
  await expect(dialog.getByRole("button", { name: "저장" })).toBeEnabled();
  await db.event.deleteMany({ where: { title: `떠난일정${id}` } });
  await dialog.getByRole("button", { name: "저장" }).click();
  await expect(page.getByText("일정을 찾을 수 없습니다.")).toBeVisible();
  await expect(event).toHaveCount(0);
});

test("달력: 이미 지워진 일정을 열면 알리고 치우며, 불러오지 못해도 공휴일은 보이고 알린다", async ({ page }) => {
  const id = uid();
  const email = `gone${id}@e2e.test`;
  await page.setViewportSize({ width: 1280, height: 1400 });
  await signup(page, `지움${id}`, email);
  const me = await db.user.findUniqueOrThrow({ where: { email } });
  const start = new Date();
  await db.event.create({ data: { title: `지울일정${id}`, start, end: new Date(start.getTime() + 60_000), ownerId: me.id } });
  await go(page, "/calendar");
  const event = page.locator(".fc-event", { hasText: `지울일정${id}` });
  await expect(event).toBeVisible();
  // 저장한 뒤 다시 불러오기에 실패하면 지금 화면을 그대로 둔다
  await page.route("**/api/calendar*", (route) => route.fulfill({ status: 500, body: "" }));
  await page.evaluate((name) => window.dispatchEvent(new Event(name)), "allo:events-changed");
  await expect(page.getByText("일정을 불러오지 못했습니다.", { exact: false })).toBeVisible();
  await expect(event).toBeVisible();
  // 주로 바꾸면 달에서 받아 둔 일정을 그대로 쓴다. 이때 실패해도 마찬가지다
  await page.getByRole("button", { name: "주", exact: true }).click();
  await expect(event).toBeVisible();
  const failed = page.waitForResponse("**/api/calendar*");
  await page.evaluate((name) => window.dispatchEvent(new Event(name)), "allo:events-changed");
  await failed;
  await page.waitForTimeout(500);
  await expect(event).toBeVisible();
  await page.getByRole("button", { name: "월", exact: true }).click();
  // 표시 방법은 서버가 답하지 않아도 바뀌고, 옮긴 일정은 옮긴 자리에 남는다
  const from = (await event.boundingBox())!;
  const target = page.locator(".fc-daygrid-day").nth(freeCell());
  const to = (await target.boundingBox())!;
  await page.mouse.move(from.x + 10, from.y + from.height / 2);
  await page.mouse.down();
  await page.mouse.move(to.x + to.width / 2, to.y + to.height / 2, { steps: 12 });
  const reload = page.waitForResponse("**/api/calendar*");
  await page.mouse.up();
  await reload;
  const moved = target.locator(".fc-event", { hasText: `지울일정${id}` });
  await expect(moved).toBeVisible();
  const again = page.waitForResponse("**/api/calendar*");
  await page.getByRole("checkbox", { name: /공휴일/ }).uncheck();
  await again;
  await expect(page.locator(".allo-holiday")).toHaveCount(0);
  await expect(moved).toBeVisible();
  await page.getByRole("checkbox", { name: /공휴일/ }).check();
  // 옮긴 일정의 창에는 옮긴 날짜가 보인다
  const day = (await target.getAttribute("data-date"))!;
  await moved.click();
  await expect(page.getByRole("dialog").getByRole("textbox", { name: "시작" })).toHaveValue(new RegExp(`^${day}`));
  await page.getByRole("dialog").getByRole("button", { name: "취소" }).click();
  await expect(page.getByRole("dialog")).toBeHidden();
  await page.unroute("**/api/calendar*");
  await db.event.deleteMany({ where: { ownerId: me.id } });
  await event.click();
  await expect(page.getByText("이미 삭제되었을 수 있습니다.", { exact: false })).toBeVisible();
  await expect(page.getByRole("dialog")).toBeHidden();
  await expect(event).toHaveCount(0);

  await page.route("**/api/calendar*", (route) => route.fulfill({ status: 500, body: "" }));
  await page.clock.setFixedTime(new Date("2027-01-15T03:00:00Z"));
  await go(page, "/calendar");
  await expect(page.getByText("일정을 불러오지 못했습니다.", { exact: false })).toBeVisible();
  await expect(page.locator(".fc-event", { hasText: "신정" }).first()).toBeVisible();
});

test("달력: 두 일정을 연달아 옮겨도 먼저 저장한 응답 때문에 나중 일정이 되돌아가지 않는다", async ({ page }) => {
  const id = uid();
  const email = `two${id}@e2e.test`;
  await page.setViewportSize({ width: 1280, height: 1400 });
  await signup(page, `연달아${id}`, email);
  const me = await db.user.findUniqueOrThrow({ where: { email } });
  const start = new Date();
  const end = new Date(start.getTime() + 60_000);
  await db.event.createMany({ data: ["가", "나"].map((n) => ({ title: `${n}일정${id}`, start, end, ownerId: me.id })) });
  const kst = new Date(start.getTime() + 9 * 3_600_000);
  const later = new Date(Date.UTC(kst.getUTCFullYear(), kst.getUTCMonth() + 1, 15, 3));
  await db.event.create({ data: { title: `다음달${id}`, start: later, end: new Date(later.getTime() + 60_000), ownerId: me.id } });
  await go(page, "/calendar");
  const cell = freeCell();
  const day = (n: number) => page.locator(".fc-daygrid-day").nth(n);
  const drag = async (name: string, to: number) => {
    const from = (await page.locator(".fc-event", { hasText: `${name}일정${id}` }).boundingBox())!;
    const box = (await day(to).boundingBox())!;
    await page.mouse.move(from.x + 10, from.y + from.height / 2);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2, { steps: 12 });
    await page.mouse.up();
  };
  await expect(page.locator(".fc-event", { hasText: id })).toHaveCount(2);
  let posts = 0;
  let releaseFirst = () => {};
  let releaseSecond = () => {};
  const first = new Promise<void>((r) => (releaseFirst = r));
  const second = new Promise<void>((r) => (releaseSecond = r));
  await page.route("**/calendar", async (route) => {
    if (route.request().method() === "POST") await (++posts === 1 ? first : second);
    await route.continue();
  });
  await drag("가", cell);
  await expect(day(cell).locator(".fc-event", { hasText: `가일정${id}` })).toBeVisible();
  await drag("나", cell + 1);
  await expect(day(cell + 1).locator(".fc-event", { hasText: `나일정${id}` })).toBeVisible();
  const saved = page.waitForResponse((r) => r.request().method() === "POST");
  releaseFirst();
  await saved;
  // 첫 저장이 끝난 뒤 다시 그릴 시간을 준다
  await page.waitForTimeout(1000);
  await expect(day(cell).locator(".fc-event", { hasText: `가일정${id}` })).toBeVisible();
  await expect(day(cell + 1).locator(".fc-event", { hasText: `나일정${id}` })).toBeVisible();
  // 저장하는 동안 다음 달로 넘겨도 바로 그린다
  await page.locator(".fc-next-button").click();
  await expect(page.locator(".fc-event", { hasText: `다음달${id}` })).toBeVisible();
  const back = page.waitForResponse("**/api/calendar*");
  await page.locator(".fc-prev-button").click();
  await back;
  // 돌아와도, 필터를 바꿔도 저장 중인 일정은 옮긴 자리에 있다
  const moved = day(cell + 1).locator(".fc-event", { hasText: `나일정${id}` });
  await expect(moved).toBeVisible();
  const filtered = page.waitForResponse("**/api/calendar*");
  await page.getByRole("button", { name: "개인", exact: true }).click();
  await filtered;
  await page.waitForTimeout(500);
  await expect(moved).toBeVisible();
  const reload = page.waitForResponse("**/api/calendar*");
  releaseSecond();
  await reload;
  await expect(page.locator(".fc-event", { hasText: id })).toHaveCount(2);
  await expect(day(cell).locator(".fc-event", { hasText: `가일정${id}` })).toBeVisible();
  await expect(day(cell + 1).locator(".fc-event", { hasText: `나일정${id}` })).toBeVisible();
});

test("달력: 옮긴 일정의 저장이 실패하면, 그사이 다시 그렸어도 제자리로 한 번만 돌아온다", async ({ page }) => {
  const id = uid();
  const email = `back${id}@e2e.test`;
  await page.setViewportSize({ width: 1280, height: 1400 });
  await signup(page, `되돌림${id}`, email);
  const me = await db.user.findUniqueOrThrow({ where: { email } });
  const start = new Date();
  await db.event.create({ data: { title: `실패일정${id}`, start, end: new Date(start.getTime() + 60_000), ownerId: me.id } });
  await go(page, "/calendar");
  const event = page.locator(".fc-event", { hasText: `실패일정${id}` });
  const from = (await event.boundingBox())!;
  const target = page.locator(".fc-daygrid-day").nth(freeCell());
  const to = (await target.boundingBox())!;
  let release = () => {};
  const held = new Promise<void>((r) => (release = r));
  await page.route("**/calendar", async (route) => {
    if (route.request().method() !== "POST") return route.continue();
    await held;
    await route.abort();
  });
  await page.mouse.move(from.x + 10, from.y + from.height / 2);
  await page.mouse.down();
  await page.mouse.move(to.x + to.width / 2, to.y + to.height / 2, { steps: 12 });
  await page.mouse.up();
  const filtered = page.waitForResponse("**/api/calendar*");
  await page.getByRole("button", { name: "개인", exact: true }).click();
  await filtered;
  await expect(target.locator(".fc-event", { hasText: `실패일정${id}` })).toBeVisible();
  await page.route("**/api/calendar*", (route) => route.fulfill({ status: 500, body: "" }));
  release();
  await expect(page.getByText("저장하지 못했습니다.", { exact: false })).toBeVisible();
  await expect(page.locator(".fc-day-today .fc-event", { hasText: `실패일정${id}` })).toBeVisible();
  await expect(event).toHaveCount(1);
  // 창에도 옮기기 전 날짜가 보인다
  const today = (await page.locator(".fc-day-today").getAttribute("data-date"))!;
  await event.click();
  await expect(page.getByRole("dialog").getByRole("textbox", { name: "시작" })).toHaveValue(new RegExp(`^${today}`));
});

test("GET /api/calendar: 로그인이 필요하고, 볼 수 없는 프로젝트의 일정은 나오지 않는다", async ({ browser }) => {
  test.setTimeout(120_000);
  const id = uid();
  const owner = await (await browser.newContext()).newPage();
  const other = await (await browser.newContext()).newPage();
  await signup(owner, `주인${id}`, `ow${id}@e2e.test`);
  await signup(other, `남${id}`, `ot${id}@e2e.test`);
  const projectId = await createProject(owner, `비밀${id}`);
  await go(owner, `/projects/${projectId}?tab=board`);
  await owner.getByRole("button", { name: "일정 추가" }).click();
  await owner.getByRole("dialog").getByLabel("제목").fill(`비밀일정${id}`);
  await owner.getByRole("dialog").getByRole("button", { name: "추가", exact: true }).last().click();
  await expect(owner.getByText(`비밀일정${id}`)).toBeVisible();

  const now = Date.now();
  const range = `start=${new Date(now - 3 * 86_400_000).toISOString()}&end=${new Date(now + 3 * 86_400_000).toISOString()}`;
  const url = `/api/calendar?${range}&scope=project&project=${projectId}`;
  expect(JSON.stringify(await (await owner.request.get(url)).json())).toContain(`비밀일정${id}`);
  const res = await other.request.get(url);
  expect(res.headers()["cache-control"]).toContain("no-store");
  expect((await res.json()).events).toEqual([]);
  expect((await other.request.get(`/api/calendar?${range}&scope=wrong`)).status()).toBe(400);

  // 뼈대(loading)가 있어도 볼 수 없거나 없는 프로젝트는 404
  expect((await other.request.get(`/projects/${projectId}`)).status()).toBe(404);
  expect((await owner.request.get("/projects/none")).status()).toBe(404);

  const anonymous = await browser.newContext();
  const denied = await anonymous.request.get(url, { maxRedirects: 0 });
  expect(denied.status()).toBe(307);
  expect(denied.headers().location).toContain("/login");

  // 로그아웃한 세션은 쿠키가 되살아나도 읽지 못한다
  const revived = (await owner.context().cookies()).filter((c) => c.name.includes("session-token"));
  expect(revived.length).toBeGreaterThan(0);
  await go(owner, "/logout");
  await expect(owner).toHaveURL(/\/login/);
  await owner.context().addCookies(revived);
  expect((await owner.request.get(url)).url()).toContain("/login");
});

test("설정의 뼈대가 먼저 떠도 #자리로 스크롤된다", async ({ page }) => {
  const id = uid();
  await page.setViewportSize({ width: 1280, height: 500 });
  await signup(page, `자리${id}`, `sc${id}@e2e.test`);
  await go(page, "/today");
  await page.getByRole("link", { name: "설정에서 입사일 입력하기" }).click();
  await expect(page.locator("#personal-leave")).toBeInViewport();
  // 주소로 바로 열어도 같다
  await page.goto("about:blank");
  await go(page, "/settings#personal-leave");
  await expect(page.locator("#personal-leave")).toBeInViewport();
});

test("메모 고정은 서버 응답을 기다리지 않고, 실패하면 되돌린다", async ({ page }) => {
  const id = uid();
  await signup(page, `고정${id}`, `pin${id}@e2e.test`);
  await go(page, "/memos");
  await page.getByRole("button", { name: "새 메모" }).click();
  await page.getByRole("dialog").getByLabel("제목").fill(`메모${id}`);
  await page.getByRole("dialog").getByRole("button", { name: "저장", exact: true }).click();
  const card = page.getByRole("article").filter({ hasText: `메모${id}` });
  await expect(card).toBeVisible();
  await expect(page.getByRole("dialog")).toBeHidden();

  // 응답을 붙잡아 두어도 바로 고정된다
  let release = () => {};
  const held = new Promise<void>((r) => (release = r));
  await page.route("**/memos", async (route) => {
    if (route.request().method() === "POST") await held;
    await route.continue();
  });
  await card.hover();
  await card.getByRole("button", { name: "상단 고정" }).click();
  await expect(card.getByRole("button", { name: "고정 해제" })).toBeVisible({ timeout: 2000 });
  const saved = page.waitForResponse((r) => r.request().method() === "POST");
  release();
  await saved;
  await page.waitForLoadState("networkidle");
  await page.unroute("**/memos");
  await go(page, "/memos");
  await expect(card.getByRole("button", { name: "고정 해제" })).toBeVisible();

  await page.route("**/memos", (route) => (route.request().method() === "POST" ? route.abort() : route.continue()));
  await card.getByRole("button", { name: "고정 해제" }).click();
  await expect(page.getByText("저장하지 못했습니다.", { exact: false })).toBeVisible();
  await expect(card.getByRole("button", { name: "고정 해제" })).toBeVisible();
});
