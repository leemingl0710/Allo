import { expect, test } from "@playwright/test";
import type { Page } from "@playwright/test";
import { getKoreanHolidays } from "../src/lib/holidays";
import { addMonths, addYears } from "../src/lib/leave";
import { db } from "./db";
import { createInvite, go, signup, uid } from "./helpers";

/** 앱 시간대(KST) 기준 오늘 */
const today = () => new Date(Date.now() + 9 * 3_600_000).toISOString().slice(0, 10);

const newPage = async (browser: import("@playwright/test").Browser) => (await browser.newContext()).newPage();

async function addCompanyDay(page: Page, title: string) {
  await go(page, "/settings");
  await page.getByLabel("공유일 이름").fill(title);
  await page.getByLabel("시작일").fill(today());
  await page.getByRole("button", { name: "공유일 추가" }).click();
  await expect(page.getByRole("list", { name: "회사 공유일 목록" }).getByText(title)).toBeVisible();
}

const leaveCard = (page: Page) => page.getByRole("button", { name: /^연차 현황/ });

const shift = (d: string, n: number) => new Date(Date.parse(`${d}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);

/** 오늘 이전의 가장 가까운 평일(주말 · 공휴일 제외). 쉬는 날은 연차를 다시 셀 때 0일이 된다 */
function lastWorkday() {
  let d = shift(today(), -1);
  const off = (x: string) =>
    [0, 6].includes(new Date(`${x}T00:00:00Z`).getUTCDay()) ||
    getKoreanHolidays(Number(x.slice(0, 4))).some((h) => h.date === x);
  while (off(d)) d = shift(d, -1);
  return d;
}

/** 홈에서 연차 현황: 카드에는 사용·잔여만, 눌러서 연 상세 창에서 지급까지 확인한다 */
async function expectLeave(page: Page, v: { granted: string; used: string; remaining: string }) {
  await go(page, "/today");
  await page.getByRole("button", { name: `연차 현황: 사용 ${v.used}, 잔여 ${v.remaining}. 자세히 보기` }).click();
  const detail = page.getByRole("dialog").filter({ hasText: "지급 내역" });
  await expect(detail.getByLabel(`연차 지급 ${v.granted}`)).toBeVisible();
  await expect(detail.getByLabel(`연차 사용 ${v.used}`)).toBeVisible();
  await expect(detail.getByLabel(`연차 잔여 ${v.remaining}`)).toBeVisible();
  return detail;
}

test("회사로 가입하면 회사 관리가 보이고, 개인으로 가입하면 회사 관리는 숨겨지고 연차는 직접 관리한다", async ({ browser }) => {
  test.setTimeout(120_000);
  const id = uid();

  const admin = await newPage(browser);
  await signup(admin, `대표${id}`, `ceo${id}@e2e.test`, undefined, { company: `알로${id}` });
  await go(admin, "/settings");
  await expect(admin.getByRole("heading", { name: "회사 관리" })).toBeVisible();
  await expect(admin.getByText(`알로${id}`, { exact: false }).first()).toBeVisible();
  await expect(admin.getByText("회사 관리자 · 1명")).toBeVisible();
  // 회사 구성원은 홈에 연차 카드가 있다 (입사일 전이면 안내)
  await go(admin, "/today");
  await expect(admin.getByText("입사일이 등록되지 않아 연차가 지급되지 않았습니다.")).toBeVisible();

  const solo = await newPage(browser);
  await signup(solo, `개인${id}`, `solo${id}@e2e.test`);
  await go(solo, "/settings");
  await expect(solo.getByRole("heading", { name: "회사 관리" })).toHaveCount(0);
  await expect(solo.getByText("개인 계정입니다.", { exact: false })).toBeVisible();
  await expect(solo.getByRole("heading", { name: "내 연차" })).toBeVisible();
  // 개인 계정도 홈에 연차 카드가 있고, 입사일은 스스로 설정에서 입력한다
  await go(solo, "/today");
  await expect(solo.getByText("입사일이 등록되지 않아 연차가 지급되지 않았습니다.")).toBeVisible();
  await expect(solo.getByRole("link", { name: "설정에서 입사일 입력하기" })).toHaveAttribute("href", "/settings#personal-leave");
  // 달력: 회사 공유일 없이 공휴일만, 날짜를 고르면 연차 등록 창이 열린다
  await go(solo, "/calendar");
  await expect(solo.getByLabel("공휴일", { exact: true })).toBeChecked();
  const cell = (await solo.locator(`.fc-daygrid-day[data-date="${today()}"] .fc-daygrid-day-frame`).boundingBox())!;
  await solo.mouse.click(cell.x + cell.width / 2, cell.y + cell.height - 4);
  await expect(solo.getByRole("dialog", { name: "연차 등록" })).toBeVisible();
});

test("개인 계정 연차: 입사일 · 기준을 직접 정하고, 회사에 합류할 때 이어가기 · 새로 시작을 고른다", async ({ browser }) => {
  test.setTimeout(180_000);
  const id = uid();
  const hire = addYears(addMonths(today(), -2), -3); // 근속 3년 → 기본 기준이면 16일
  const workday = new Date(`${lastWorkday()}T00:00:00Z`);

  const a = await newPage(browser);
  await signup(a, `대표${id}`, `pa${id}@e2e.test`, undefined, { company: `합류사${id}` });

  /** 개인 계정을 만들고 입사일 입력 + 최근 평일 하루 사용한 기록을 넣는다 */
  async function personal(tag: string, mail: string) {
    const p = await newPage(browser);
    await signup(p, `${tag}${id}`, `${mail}${id}@e2e.test`);
    await go(p, "/settings");
    const form = p.locator("form").filter({ has: p.getByLabel("입사일", { exact: true }) });
    await form.getByLabel("입사일", { exact: true }).fill(hire);
    await form.getByRole("button", { name: "저장", exact: true }).click();
    await expect(p.getByText("입사일을 저장하고 연차를 다시 계산했습니다.")).toBeVisible();
    await expectLeave(p, { granted: "16일", used: "0일", remaining: "16일" });
    const user = await db.user.findUniqueOrThrow({ where: { email: `${mail}${id}@e2e.test` } });
    expect(user.companyId).toBeNull();
    const usage = await db.leaveUsage.create({
      data: { userId: user.id, companyId: null, startDate: workday, endDate: workday, days: 1, unit: "FULL", status: "USED" },
    });
    await expectLeave(p, { granted: "16일", used: "1일", remaining: "15일" });
    await p.keyboard.press("Escape");
    return { p, user, usage };
  }

  async function join(p: Page, mode: "이어가기" | "새로 시작") {
    await go(p, `/join/${await createInvite(a)}`);
    await expect(p.getByRole("heading", { name: "개인 계정으로 관리하던 연차가 있습니다" })).toBeVisible();
    const button = p.getByRole("button", { name: "이 회사에 합류" });
    await expect(button).toBeDisabled(); // 고르기 전에는 합류할 수 없다
    await p.getByRole("radio", { name: new RegExp(`^${mode}`) }).check();
    await button.click();
    await expect(p.getByText(`'합류사${id}'에 합류했습니다.`)).toBeVisible();
    await expect(p).toHaveURL(/\/today/);
  }

  // 개인 기준을 바꾸면 내 연차가 다시 계산된다: 기본 20일 → 근속 3년 21일
  const c = await personal("이어", "carry");
  await go(c.p, "/settings");
  await c.p.getByLabel("최대 일수").fill("30");
  await c.p.getByLabel("기본 일수").fill("20");
  await c.p.getByRole("button", { name: "연차 기준 저장" }).click();
  await expect(c.p.getByText("연차 기준을 저장하고 내 연차를 다시 계산했습니다.")).toBeVisible();
  await expectLeave(c.p, { granted: "21일", used: "1일", remaining: "20일" });
  await c.p.keyboard.press("Escape");

  // 이어가기: 입사일과 사용 기록이 회사로 옮겨지고, 연차는 회사 기준(기본 15일 → 16일)으로 다시 계산된다
  await join(c.p, "이어가기");
  await expectLeave(c.p, { granted: "16일", used: "1일", remaining: "15일" });
  const carried = await db.user.findUniqueOrThrow({ where: { id: c.user.id } });
  expect(carried.companyId).not.toBeNull();
  expect(carried.hireDate?.toISOString().slice(0, 10)).toBe(hire);
  const moved = await db.leaveUsage.findUniqueOrThrow({ where: { id: c.usage.id } });
  expect(moved.companyId).toBe(carried.companyId);
  expect(moved.archivedAt).toBeNull();
  // 회사 구성원이 되면 내 연차 설정 대신 회사 관리자가 관리한다
  await go(c.p, "/settings");
  await expect(c.p.getByRole("heading", { name: "내 연차" })).toHaveCount(0);

  // 새로 시작: 개인 기록은 보관되고 입사일이 비워진다
  const f = await personal("새로", "fresh");
  await join(f.p, "새로 시작");
  await expect(f.p.getByText("입사일이 등록되지 않아 연차가 지급되지 않았습니다.")).toBeVisible();
  await expect(f.p.getByText("회사 관리자에게 입사일 등록을 요청하세요.", { exact: false })).toBeVisible();
  const fresh = await db.user.findUniqueOrThrow({ where: { id: f.user.id } });
  expect(fresh.companyId).not.toBeNull();
  expect(fresh.hireDate).toBeNull();
  const archived = await db.leaveUsage.findUniqueOrThrow({ where: { id: f.usage.id } });
  expect(archived.archivedAt).not.toBeNull();
  expect(archived.companyId).toBeNull();
  expect(await db.leaveGrant.count({ where: { userId: f.user.id, archivedAt: null } })).toBe(0);
  await db.$disconnect();
});

test("초대 링크로 합류하면 연차와 회사 공유일이 보이고, 다른 회사의 공유일·구성원은 보이지 않는다", async ({ browser }) => {
  test.setTimeout(180_000);
  const id = uid();

  // 회사 A: 관리자 + 공유일
  const a = await newPage(browser);
  await signup(a, `에이${id}`, `ca${id}@e2e.test`, undefined, { company: `에이사${id}` });
  await addCompanyDay(a, `에이행사${id}`);
  const code = await createInvite(a);

  // 회사 B: 다른 관리자 + 공유일
  const b = await newPage(browser);
  await signup(b, `비${id}`, `cb${id}@e2e.test`, undefined, { company: `비사${id}` });
  await addCompanyDay(b, `비행사${id}`);

  // 개인으로 가입한 사람이 나중에 A의 초대 링크를 열어 합류
  const p = await newPage(browser);
  await signup(p, `합류${id}`, `cp${id}@e2e.test`);
  await go(p, "/today");
  await expect(leaveCard(p)).toHaveCount(0);
  await go(p, `/join/${code}`);
  await expect(p.getByRole("heading", { name: `에이사${id}` })).toBeVisible();
  await p.getByRole("button", { name: "이 회사에 합류" }).click();
  await expect(p).toHaveURL(/\/today/);
  await expect(p.getByText("입사일이 등록되지 않아 연차가 지급되지 않았습니다.")).toBeVisible();
  await go(p, "/calendar");
  await expect(p.locator(".fc-event", { hasText: `[회사] 에이행사${id}` })).toBeVisible();
  await expect(p.locator(".fc-event", { hasText: `비행사${id}` })).toHaveCount(0);
  await go(p, "/settings");
  await expect(p.getByText("구성원 · 2명")).toBeVisible();
  await expect(p.getByRole("heading", { name: "회사 관리" })).toHaveCount(0);

  // 이미 회사에 속한 사람은 다른 회사 초대로 합류할 수 없다
  const bCode = await createInvite(b);
  await go(p, `/join/${bCode}`);
  await expect(p.getByText(`이미 '에이사${id}'에 속해 있습니다.`, { exact: false })).toBeVisible();
  await expect(p.getByRole("button", { name: "이 회사에 합류" })).toHaveCount(0);

  // 회사 B 관리자: A의 공유일 · 구성원이 보이지 않는다
  await go(b, "/calendar");
  await expect(b.locator(".fc-event", { hasText: `[회사] 비행사${id}` })).toBeVisible();
  await expect(b.locator(".fc-event", { hasText: `에이행사${id}` })).toHaveCount(0);
  await go(b, "/settings");
  await expect(b.getByRole("row", { name: new RegExp(`비${id}`) })).toBeVisible();
  await expect(b.getByRole("row", { name: new RegExp(`(에이|합류)${id}`) })).toHaveCount(0);
  await expect(b.getByRole("list", { name: "회사 공유일 목록" }).getByText(`에이행사${id}`)).toHaveCount(0);

  // 회사 A 관리자: 합류한 구성원이 목록에 보인다
  await go(a, "/settings");
  await expect(a.getByRole("row", { name: new RegExp(`합류${id}`) })).toBeVisible();
});

test("초대 링크 다시 만들기 · 끄기, 구성원 나가기 · 내보내기, 마지막 관리자는 나갈 수 없다", async ({ browser }) => {
  test.setTimeout(180_000);
  const id = uid();

  const a = await newPage(browser);
  await signup(a, `관리${id}`, `ia${id}@e2e.test`, undefined, { company: `초대사${id}` });
  const oldCode = await createInvite(a);

  // 다시 만들면 예전 링크는 쓸 수 없다
  await a.getByRole("button", { name: "다시 만들기" }).click();
  await expect(a.getByText("새 초대 링크를 만들었습니다.", { exact: false })).toBeVisible();
  await expect(a.getByLabel("초대 링크 주소")).not.toHaveValue(new RegExp(`${oldCode}$`));
  const code = (await a.getByLabel("초대 링크 주소").inputValue()).split("/join/")[1];

  const anon = await newPage(browser);
  await go(anon, `/join/${oldCode}`);
  await expect(anon.getByText("초대 링크를 쓸 수 없습니다")).toBeVisible();

  // 로그인하지 않고 새 링크를 열면 가입하고 합류로 안내 → 가입하면 구성원
  await go(anon, `/join/${code}`);
  await expect(anon.getByRole("heading", { name: `초대사${id}` })).toBeVisible();
  await expect(anon.getByRole("link", { name: "가입하고 합류" })).toHaveAttribute("href", `/signup?invite=${code}`);
  const m = await newPage(browser);
  await signup(m, `멤버${id}`, `im${id}@e2e.test`, undefined, { invite: code });
  await go(m, "/settings");
  await expect(m.getByText(`초대사${id}`, { exact: false }).first()).toBeVisible();

  // 끄면 링크를 쓸 수 없다
  await go(a, "/settings");
  await a.getByRole("button", { name: "초대 끄기" }).click();
  await expect(a.getByText("초대 링크가 꺼져 있습니다.")).toBeVisible();
  await go(anon, `/join/${code}`);
  await expect(anon.getByText("초대 링크를 쓸 수 없습니다")).toBeVisible();

  // 다른 구성원이 있는 동안 마지막 관리자는 나갈 수 없다
  await a.getByRole("button", { name: "회사 나가기" }).click();
  await expect(a.getByText("다른 구성원을 회사 관리자로 지정한 뒤 나갈 수 있습니다.")).toBeVisible();

  // 구성원은 스스로 나갈 수 있다 → 개인 계정. 그 회사에서 쓴 연차는 회사 기록으로 남는다
  const member = await db.user.findUniqueOrThrow({ where: { email: `im${id}@e2e.test` } });
  const past = new Date(`${today()}T00:00:00Z`);
  const used = await db.leaveUsage.create({
    data: { userId: member.id, companyId: member.companyId!, startDate: past, endDate: past, days: 1, unit: "FULL", status: "USED" },
  });
  await m.getByRole("button", { name: "회사 나가기" }).click();
  await expect(m.getByText("회사에서 나왔습니다.")).toBeVisible();
  await expect(m.getByText("개인 계정입니다.", { exact: false })).toBeVisible();
  await go(m, "/today");
  await expect(leaveCard(m)).toHaveCount(0);

  // 다시 초대해 합류시킨 뒤 관리자가 내보낸다
  await go(a, "/settings");
  await a.getByRole("button", { name: "초대 링크 만들기" }).click();
  const again = (await a.getByLabel("초대 링크 주소").inputValue()).split("/join/")[1];
  await go(m, `/join/${again}`);
  await m.getByRole("button", { name: "이 회사에 합류" }).click();
  await expect(m).toHaveURL(/\/today/);
  // 다시 합류해도 예전 재직 기간의 사용 내역은 섞이지 않는다 (보관된 채 남아 있다)
  const kept = await db.leaveUsage.findUniqueOrThrow({ where: { id: used.id } });
  expect(kept.archivedAt).not.toBeNull();
  expect(kept.status).toBe("USED");
  await go(m, "/calendar");
  await expect(m.locator(".allo-leave")).toHaveCount(0);
  await go(a, "/settings");
  await a.getByRole("button", { name: `멤버${id} 내보내기` }).click();
  await expect(a.getByText(`멤버${id}님을 회사에서 내보냈습니다.`)).toBeVisible();
  await expect(a.getByRole("row", { name: new RegExp(`멤버${id}`) })).toHaveCount(0);
  await go(m, "/settings");
  await expect(m.getByText("개인 계정입니다.", { exact: false })).toBeVisible();
  // 내보내면 쓰던 초대 링크도 꺼진다
  await expect(a.getByText("초대 링크가 꺼져 있습니다.")).toBeVisible();
  await go(m, `/join/${again}`);
  await expect(m.getByText("초대 링크를 쓸 수 없습니다")).toBeVisible();

  // 혼자 남은 관리자는 나갈 수 있다 (회사도 함께 사라진다)
  await go(a, "/settings");
  await a.getByRole("button", { name: "회사 나가기" }).click();
  await expect(a.getByText("회사에서 나왔습니다.")).toBeVisible();
  await expect(a.getByRole("heading", { name: "회사 관리" })).toHaveCount(0);
  // 회사 기록은 남는다
  expect(await db.leaveUsage.count({ where: { id: used.id } })).toBe(1);
  await db.$disconnect();
});
