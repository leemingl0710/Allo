import { expect, test } from "@playwright/test";
import type { Page } from "@playwright/test";
import { addMonths, addYears } from "../src/lib/leave";
import { db } from "./db";
import { createInvite, go, signup, uid } from "./helpers";

/** 앱 시간대(KST) 기준 오늘 */
const today = () => new Date(Date.now() + 9 * 3_600_000).toISOString().slice(0, 10);
const hire = addYears(addMonths(today(), -2), -3); // 근속 3년 → 기본 기준이면 16일

const toggle = (page: Page) => page.getByRole("switch", { name: "연차 관리 사용" });
const leaveCard = (page: Page) => page.getByRole("button", { name: /^연차 현황/ });

async function setLeave(page: Page, on: boolean) {
  await go(page, "/settings");
  await toggle(page).setChecked(on);
  await expect(page.getByText(on ? "연차 기능을 켰습니다." : "연차 기능을 껐습니다.")).toBeVisible();
  await expect(toggle(page)).toBeChecked({ checked: on });
}

/** 오늘 칸의 빈 곳을 누른다 */
async function clickToday(page: Page) {
  const cell = (await page.locator(`.fc-daygrid-day[data-date="${today()}"] .fc-daygrid-day-frame`).boundingBox())!;
  await page.mouse.click(cell.x + cell.width / 2, cell.y + cell.height - 4);
}

/** 오늘 하루 쓴 연차를 넣는다 */
async function useToday(email: string) {
  const user = await db.user.findUniqueOrThrow({ where: { email } });
  const date = new Date(`${today()}T00:00:00Z`);
  return db.leaveUsage.create({
    data: { userId: user.id, companyId: user.companyId, startDate: date, endDate: date, days: 1, unit: "FULL", status: "USED" },
  });
}

async function expectLeaveOn(page: Page) {
  await go(page, "/today");
  await expect(page.getByRole("button", { name: "연차 현황: 사용 1일, 잔여 15일. 자세히 보기" })).toBeVisible();
  await go(page, "/calendar");
  await expect(page.locator(".allo-leave")).toHaveCount(1);
  await clickToday(page);
  await expect(page.getByRole("dialog", { name: "연차 등록" })).toBeVisible();
}

async function expectLeaveOff(page: Page) {
  await go(page, "/today");
  await expect(page.getByRole("heading", { name: /오늘 할 일/ })).toBeVisible();
  await expect(leaveCard(page)).toHaveCount(0);
  await expect(page.getByText("연차", { exact: false })).toHaveCount(0);
  await go(page, "/calendar");
  await expect(page.locator(`.fc-daygrid-day[data-date="${today()}"]`)).toBeVisible();
  await expect(page.locator(".allo-leave")).toHaveCount(0);
  // 날짜를 고르면 연차 등록 창 없이 바로 일정 등록 창이 열린다
  await clickToday(page);
  await expect(page.getByRole("dialog").getByLabel("제목")).toBeVisible();
  await expect(page.getByRole("dialog", { name: "연차 등록" })).toHaveCount(0);
}

test.afterAll(() => db.$disconnect());

test("개인 계정: 설정에서 연차를 끄면 홈 · 달력에서 사라지고, 다시 켜면 기존 기록 그대로 돌아온다", async ({ page, context }) => {
  test.setTimeout(120_000);
  const id = uid();
  const email = `lt${id}@e2e.test`;
  await signup(page, `개인${id}`, email);
  await go(page, "/settings");
  await expect(toggle(page)).toBeChecked(); // 기본은 켜짐
  await page.getByLabel("입사일", { exact: true }).fill(hire);
  await page.locator("form").filter({ has: page.getByLabel("입사일", { exact: true }) }).getByRole("button", { name: "저장", exact: true }).click();
  await expect(page.getByText("입사일을 저장하고 연차를 다시 계산했습니다.")).toBeVisible();
  const usage = await useToday(email);
  await expectLeaveOn(page);

  // 끄기 전에 열어 둔 달력에서 등록 · 취소해도 서버가 거절한다
  const stale = await context.newPage();
  await go(stale, "/calendar");
  await stale.locator(".allo-leave").click();

  await setLeave(page, false);
  await expect(page.getByLabel("입사일", { exact: true })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "연차 기준 저장" })).toHaveCount(0);
  await expectLeaveOff(page);

  await stale.getByRole("button", { name: "연차 취소" }).click();
  await expect(stale.getByText("연차 기능이 꺼져 있습니다.").first()).toBeVisible();
  expect((await db.leaveUsage.findUniqueOrThrow({ where: { id: usage.id } })).status).toBe("USED");

  // 연결이 끊긴 채 켜면 오류 화면 대신 알림만 뜨고 꺼진 상태로 돌아온다
  await go(page, "/settings");
  await context.setOffline(true);
  await toggle(page).click();
  await expect(page.getByText("저장하지 못했습니다. 잠시 뒤 다시 시도해 주세요.")).toBeVisible();
  await expect(toggle(page)).not.toBeChecked();
  await context.setOffline(false);

  await setLeave(page, true);
  await expect(page.getByLabel("입사일", { exact: true })).toHaveValue(hire);
  await expectLeaveOn(page);
});

test("회사 계정: 관리자가 연차를 끄면 구성원 화면에서도 사라지고, 구성원은 바꿀 수 없다", async ({ browser }) => {
  test.setTimeout(180_000);
  const id = uid();
  const admin = await (await browser.newContext()).newPage();
  const member = await (await browser.newContext()).newPage();
  await signup(admin, `관리${id}`, `lta${id}@e2e.test`, undefined, { company: `회사${id}` });
  await signup(member, `구성${id}`, `ltm${id}@e2e.test`, undefined, { invite: await createInvite(admin) });

  await go(admin, "/settings");
  const row = admin.getByRole("row", { name: new RegExp(`구성${id}`) });
  await row.getByLabel(`구성${id} 입사일`).fill(hire);
  await row.getByRole("button", { name: "저장" }).click();
  await expect(admin.getByText(`구성${id}님의 입사일을 저장했습니다.`)).toBeVisible();
  await useToday(`ltm${id}@e2e.test`);
  await expectLeaveOn(member);

  await setLeave(admin, false);
  // 연차 관리 화면은 숨기고, 스위치와 구성원 관리는 남긴다
  await expect(admin.getByRole("button", { name: "연차 기준 저장" })).toHaveCount(0);
  await expect(admin.getByLabel(`구성${id} 입사일`)).toHaveCount(0);
  await expect(admin.getByLabel(`구성${id} 회사 관리자`)).toBeVisible();

  await expectLeaveOff(member);
  await go(member, "/settings");
  await expect(member.getByText("회사 관리자가 연차 사용 여부를 정합니다.")).toBeVisible();
  await expect(toggle(member)).toHaveCount(0);
  await expect(member.getByText("연차 기준")).toHaveCount(0);

  await setLeave(admin, true);
  await expect(admin.getByLabel(`구성${id} 입사일`)).toHaveValue(hire);
  await expectLeaveOn(member);
});
