import { expect, test } from "@playwright/test";
import { getKoreanHolidays } from "../src/lib/holidays";
import { addMonths, addYears } from "../src/lib/leave";
import type { Page } from "@playwright/test";
import { db, makeCompanyAdmin } from "./db";
import { go, signup, uid } from "./helpers";

/** 앱 시간대(KST) 기준 오늘 */
const today = () => new Date(Date.now() + 9 * 3_600_000).toISOString().slice(0, 10);
const shift = (d: string, n: number) => new Date(Date.parse(`${d}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);

/** 달력을 date가 있는 달로 넘긴다 (지금 보이는 달 = 이번 달에서 시작) */
async function gotoMonth(page: Page, date: string) {
  const [y, m] = today().split("-").map(Number);
  const [ty, tm] = date.split("-").map(Number);
  for (let i = 0; i < (ty - y) * 12 + (tm - m); i++) await page.locator(".fc-next-button").click();
}

/** 홈에서 연차 현황: 카드에는 사용·잔여만, 눌러서 연 상세 창에서 지급까지 확인한 뒤 닫는다 */
async function expectLeave(page: Page, v: { granted: string; used: string; remaining: string }) {
  await go(page, "/today");
  const card = page.getByRole("button", { name: `연차 현황: 사용 ${v.used}, 잔여 ${v.remaining}. 자세히 보기` });
  await expect(card).toHaveAttribute("aria-expanded", "false");
  await card.press("Enter"); // 키보드로 연다
  const detail = page.getByRole("dialog").filter({ hasText: "지급 내역" });
  await expect(detail.getByLabel(`연차 지급 ${v.granted}`)).toBeVisible();
  await expect(detail.getByLabel(`연차 사용 ${v.used}`)).toBeVisible();
  await expect(detail.getByLabel(`연차 잔여 ${v.remaining}`)).toBeVisible();
  return detail;
}

/** 다음 주 이후 첫 화~목: 사흘 모두 근무일이고 같은 달 (끌어 고르기용) */
function nextWorkTriple() {
  const off = new Set(
    [0, 1].flatMap((k) => getKoreanHolidays(Number(today().slice(0, 4)) + k)).map((h) => h.date),
  );
  for (let d = shift(today(), 7); ; d = shift(d, 1)) {
    const days = [d, shift(d, 1), shift(d, 2)];
    if (new Date(`${d}T00:00:00Z`).getUTCDay() === 2 && days.every((x) => !off.has(x)) && days[2].slice(0, 7) === d.slice(0, 7)) return days;
  }
}

test("회사 관리: 연차 기준 · 입사일 → 홈 연차 현황, 회사 공유일 · 공휴일 달력, 달력에서 연차 등록 · 취소", async ({ browser }) => {
  // 두 명 가입 + 설정 · 홈 · 달력을 여러 번 오가므로 기본 60초로는 모자란다
  test.setTimeout(240_000);
  const id = uid();
  // 전역 설정(연차 기준)을 바꾸므로 끝나면 원래대로 돌린다
  const savedPolicy = await db.leavePolicy.findUnique({ where: { id: "default" } });
  try {
    const a = await (await browser.newContext()).newPage();
    const b = await (await browser.newContext()).newPage();
    await signup(a, `관리자${id}`, `a${id}@e2e.test`);
    await signup(b, `직원${id}`, `b${id}@e2e.test`);
    await makeCompanyAdmin(`a${id}@e2e.test`);

    // 입사일이 없으면 지급 없음
    await go(a, "/today");
    await expect(a.getByText("입사일이 등록되지 않아 연차가 지급되지 않았습니다.")).toBeVisible();

    // 연차 기준: 입사일 기준, 기본 15일, 2년마다 1일, 최대 25일
    await go(a, "/settings");
    await expect(a.getByRole("heading", { name: "회사 관리" })).toBeVisible();
    await a.getByRole("combobox", { name: "연차 기준" }).selectOption("HIRE_DATE");
    await a.getByLabel("기본 일수").fill("15");
    await a.getByLabel("가산 주기(년)").fill("2");
    await a.getByLabel("가산 일수").fill("1");
    await a.getByLabel("최대 일수").fill("25");
    await expect(a.getByText("근속 1년 15일 · 3년 16일")).toBeVisible();
    await a.getByRole("button", { name: "연차 기준 저장" }).click();
    await expect(a.getByText("연차 기준을 저장하고 구성원 연차를 다시 계산했습니다.")).toBeVisible();

    // 입사 3년 2개월 → 근속 3년 연차 16일
    const hire = addYears(addMonths(today(), -2), -3);
    const row = a.getByRole("row", { name: new RegExp(`관리자${id}`) });
    await row.getByLabel(`관리자${id} 입사일`).fill(hire);
    await row.getByRole("button", { name: "저장" }).click();
    await expect(a.getByText(`관리자${id}님의 입사일을 저장했습니다.`)).toBeVisible();

    const first = await expectLeave(a, { granted: "16일", used: "0일", remaining: "16일" });
    await expect(first.getByText(/다음 지급: .* 연차 16일/)).toBeVisible();
    await a.keyboard.press("Escape");
    await expect(first).toBeHidden();

    // 기준을 바꾸면 유효한 연차가 다시 계산된다: 기본 20일 → 근속 3년 21일
    await go(a, "/settings");
    await a.getByLabel("최대 일수").fill("30");
    await a.getByLabel("기본 일수").fill("20");
    await a.getByRole("button", { name: "연차 기준 저장" }).click();
    await expect(a.getByText("연차 기준을 저장하고 구성원 연차를 다시 계산했습니다.")).toBeVisible();
    await expectLeave(a, { granted: "21일", used: "0일", remaining: "21일" });

    // 지난 사용 내역도 사용·잔여에 반영 (달력 등록은 아래에서 확인)
    const user = await db.user.findUniqueOrThrow({ where: { email: `a${id}@e2e.test` } });
    await db.leaveUsage.create({
      data: { userId: user.id, startDate: new Date(`${today()}T00:00:00Z`), endDate: new Date(`${today()}T00:00:00Z`), days: 1.5, unit: "FULL", status: "USED" },
    });
    await expectLeave(a, { granted: "21일", used: "1.5일", remaining: "19.5일" });

    // 회사 공유일 추가 → 모든 구성원 달력에 보임
    await go(a, "/settings");
    await a.getByLabel("공유일 이름").fill(`창립${id}`);
    await a.getByLabel("시작일").fill(today());
    await a.getByRole("button", { name: "공유일 추가" }).click();
    await expect(a.getByText("회사 공유일을 추가했습니다.", { exact: false })).toBeVisible();
    await expect(a.getByRole("list", { name: "회사 공유일 목록" }).getByText(`창립${id}`)).toBeVisible();

    // 일반 구성원: 회사 관리 없음, 입사일 없음 안내, 달력에 공유일
    await go(b, "/settings");
    await expect(b.getByRole("heading", { name: "회사 관리" })).toHaveCount(0);
    await go(b, "/today");
    await expect(b.getByText("회사 관리자에게 입사일 등록을 요청하세요.", { exact: false })).toBeVisible();
    await go(b, "/calendar");
    const companyEvent = b.locator(".fc-event", { hasText: `[회사] 창립${id}` });
    await expect(companyEvent).toBeVisible();
    // 공유일을 누르면 편집 창 대신 이름만 알려 준다
    await companyEvent.click();
    await expect(b.getByRole("dialog")).toBeHidden();

    // 공휴일: 이번 달부터 공휴일이 있는 첫 달로 이동해 확인
    const month = today().slice(0, 7);
    const holiday = [...getKoreanHolidays(Number(month.slice(0, 4))), ...getKoreanHolidays(Number(month.slice(0, 4)) + 1)].find(
      (h) => h.date.slice(0, 7) >= month,
    )!;
    const [y, m] = month.split("-").map(Number);
    const [hy, hm] = holiday.date.split("-").map(Number);
    for (let i = 0; i < (hy - y) * 12 + (hm - m); i++) await b.locator(".fc-next-button").click();
    await expect(b.locator(".fc-event", { hasText: holiday.name }).first()).toBeVisible();
    await expect(b.locator(`.fc-daygrid-day[data-date="${holiday.date}"]`)).toHaveClass(/allo-day-off/);

    // 끄면 공휴일·공유일이 모두 숨겨진다
    // 이번 달에 공휴일이 있었으면 이동하지 않았고, 그때 '오늘' 버튼은 비활성이다
    const todayBtn = b.locator(".fc-today-button");
    if (await todayBtn.isEnabled()) await todayBtn.click();
    await b.getByLabel("공휴일·회사 공유일").uncheck();
    await expect(b.locator(".allo-holiday")).toHaveCount(0);
    await b.getByLabel("공휴일·회사 공유일").check();
    await expect(companyEvent).toBeVisible();

    // 달력에서 사흘을 끌어 연차 등록 → 잔여 감소
    const [d1, d2, d3] = nextWorkTriple();
    await go(a, "/calendar");
    await gotoMonth(a, d1);
    const cell = (d: string) => a.locator(`.fc-daygrid-day[data-date="${d}"] .fc-daygrid-day-frame`);
    const from = (await cell(d1).boundingBox())!;
    const to = (await cell(d3).boundingBox())!;
    await a.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
    await a.mouse.down();
    await a.mouse.move(to.x + to.width / 2, to.y + to.height / 2, { steps: 8 });
    await a.mouse.up();
    const pop = a.getByRole("dialog", { name: "연차 등록" });
    await expect(pop).toBeVisible();
    await expect(pop.getByText("연차 3일 · 등록 후 잔여 16.5일")).toBeVisible();
    await expect(pop.getByRole("button", { name: "오전 반차" })).toBeDisabled(); // 여러 날이면 반차 불가
    await pop.getByRole("button", { name: "연차 등록" }).click();
    await expect(a.getByText("연차 3일을 등록했습니다.")).toBeVisible();
    await expect(pop).toBeHidden();
    // 여러 날 연차 막대는 시작일 칸에 그려진다 (오늘 날짜의 다른 연차와 섞이지 않게 칸으로 좁힌다)
    const leaveEvent = a.locator(`.fc-daygrid-day[data-date="${d1}"] .allo-leave`, { hasText: "연차" });
    await expect(leaveEvent.first()).toBeVisible();

    // 같은 날을 다시 고르면 겹친다고 막는다
    const mid = (await cell(d2).boundingBox())!;
    await a.mouse.click(mid.x + mid.width / 2, mid.y + mid.height - 4); // 연차 막대 말고 빈 곳
    await expect(pop.getByText(/이미 연차를 등록했습니다/)).toBeVisible();
    await expect(pop.getByRole("button", { name: "연차 등록" })).toBeDisabled();
    await a.keyboard.press("Escape");
    await expect(pop).toBeHidden();

    // 홈 상세: 사용 예정에 방금 등록한 연차가 있다
    const afterReg = await expectLeave(a, { granted: "21일", used: "4.5일", remaining: "16.5일" });
    await expect(afterReg.getByRole("region", { name: "사용 예정" }).getByText("−3일")).toBeVisible();
    await a.keyboard.press("Escape");

    // 등록한 연차를 눌러 취소 → 복구
    await go(a, "/calendar");
    await gotoMonth(a, d1);
    await leaveEvent.first().click();
    const detail = a.getByRole("dialog").filter({ hasText: "3일 차감" });
    await detail.getByRole("button", { name: "연차 취소" }).click();
    await expect(a.getByText("연차를 취소했습니다. 3일이 복구되었습니다.")).toBeVisible();
    await expect(leaveEvent).toHaveCount(0);
    await expectLeave(a, { granted: "21일", used: "1.5일", remaining: "19.5일" });
    await a.keyboard.press("Escape");

    // 홈 상세 창에서도 취소할 수 있다: 하루 등록 → 홈에서 취소
    await go(a, "/calendar");
    await gotoMonth(a, d1);
    const one = (await cell(d1).boundingBox())!;
    await a.mouse.click(one.x + one.width / 2, one.y + one.height - 4);
    await pop.getByRole("button", { name: "오후 반차" }).click();
    await expect(pop.getByText("오후 반차 0.5일 · 등록 후 잔여 19일")).toBeVisible();
    await pop.getByRole("button", { name: "연차 등록" }).click();
    await expect(a.getByText("오후 반차 0.5일을 등록했습니다.")).toBeVisible();
    const home = await expectLeave(a, { granted: "21일", used: "2일", remaining: "19일" });
    await home.getByRole("button", { name: /오후 반차 취소$/ }).click();
    await expect(a.getByText("연차를 취소했습니다. 0.5일이 복구되었습니다.")).toBeVisible();
    await expect(home.getByLabel("연차 잔여 19.5일")).toBeVisible();
    await a.keyboard.press("Escape");

    // 공유일 삭제
    await go(a, "/settings");
    await a.getByRole("button", { name: `창립${id} 삭제` }).click();
    await expect(a.getByText("공유일을 삭제했습니다.")).toBeVisible();
  } finally {
    if (savedPolicy) await db.leavePolicy.update({ where: { id: "default" }, data: savedPolicy });
    else await db.leavePolicy.deleteMany({ where: { id: "default" } });
    await db.companyDay.deleteMany({ where: { title: `창립${id}` } });
    await db.$disconnect();
  }
});
