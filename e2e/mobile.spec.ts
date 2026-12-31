import { expect, test, type Page } from "@playwright/test";
import { db } from "./db";
import { go, signup, uid } from "./helpers";

/**
 * 모바일 화면에서 긴 제목·본문이 있어도 화면이 옆으로 밀리지 않는지 확인한다.
 * 실제 스크롤은 문서가 아니라 <main> 안에서 일어나므로 문서와 <main>을 함께 잰다.
 */
const WORD = "Supercalifragilisticexpialidocious".repeat(4);
const URL_ = `https://example.com/${"very-long-path-segment/".repeat(5)}?query=${"abcdefghij".repeat(6)}`;
const KOREAN = "아주긴한글제목이띄어쓰기없이계속이어지는경우에도화면너비를넘지않아야합니다".repeat(3);
const SENTENCE = "여러 팀이 함께 보는 긴 문장으로 된 제목이라서 화면 너비를 훌쩍 넘어가는 경우를 확인합니다. ".repeat(2).trim();
const LONG = [WORD, URL_, KOREAN, SENTENCE];

/** 옆으로 스크롤하는 것이 의도된 곳: 칸반, 간트차트, 프로젝트 탭 줄 */
const SCROLLERS = '[aria-label="간트차트"], div:has(> section[aria-label$=" 열"]), nav';

async function overflow(page: Page) {
  return page.evaluate((scrollers) => {
    const name = (el: Element) => `${el.tagName.toLowerCase()}.${String(el.getAttribute("class") ?? "").slice(0, 80)}`;
    const root = document.documentElement;
    const main = document.querySelector("main")!;
    const dialog = document.querySelector("dialog[open]");
    const found: string[] = [];
    for (const el of [root, main, ...(dialog ? [dialog] : [])])
      if (el.scrollWidth > el.clientWidth) found.push(`가로 스크롤 ${el.scrollWidth}>${el.clientWidth}: ${name(el)}`);
    for (const el of (dialog ?? main).querySelectorAll("*")) {
      if (el.parentElement?.closest(scrollers)) continue;
      const cs = getComputedStyle(el);
      // 의도하지 않은 안쪽 가로 스크롤 (세로 스크롤 상자가 옆으로도 밀리는 경우). 입력칸은 원래 안에서 스크롤한다
      if (!el.matches(`${scrollers}, input, textarea, select`) && /auto|scroll/.test(cs.overflowX) && el.scrollWidth > el.clientWidth + 1)
        found.push(`안쪽 가로 스크롤 ${el.scrollWidth}>${el.clientWidth}: ${name(el)}`);
      const r = el.getBoundingClientRect();
      // 말줄임(overflow: hidden) 안쪽에서 잘린 요소는 화면에 보이지 않으므로 뺀다
      // 화면 왼쪽 밖에 완전히 숨긴 스크린리더용 요소(FullCalendar 표 머리글)도 뺀다
      let clipped = false;
      for (let p = el.parentElement; p && p !== main; p = p.parentElement) if (/hidden|clip/.test(getComputedStyle(p).overflowX)) clipped = true;
      if (!clipped && r.width > 0 && (r.right > root.clientWidth + 1 || (r.left < -1 && r.right > 0)))
        found.push(`화면 밖 ${Math.round(r.left)}~${Math.round(r.right)}: ${name(el)}`);
    }
    return found;
  }, SCROLLERS);
}

async function check(page: Page, label: string) {
  // 화면 확인용: MOBILE_SHOTS=<폴더>를 주면 그 폴더에 화면을 남긴다
  if (process.env.MOBILE_SHOTS) await page.screenshot({ path: `${process.env.MOBILE_SHOTS}/${page.viewportSize()!.width}-${label}.png` });
  expect.soft(await overflow(page), label).toEqual([]);
}

/** 화면으로 하나씩 만들면 오래 걸리므로 긴 내용은 DB에 바로 넣는다 */
async function seed(email: string) {
  const me = await db.user.findUniqueOrThrow({ where: { email } });
  const other = await db.user.create({
    data: { email: `${"long".repeat(12)}${uid()}@e2e.test`, passwordHash: "-", name: "가나다라마바사아자차".repeat(5) },
  });
  const project = await db.project.create({
    data: {
      name: "P".repeat(80),
      description: URL_,
      ownerId: me.id,
      members: { create: [{ userId: me.id, role: "OWNER" }, { userId: other.id, role: "EDITOR" }] },
    },
  });
  const day = 86_400_000;
  const now = Date.now();
  const events = [];
  for (const [i, title] of LONG.entries()) {
    const status = (["TODO", "IN_PROGRESS", "QA", "DONE"] as const)[i];
    const projectId = i % 2 ? null : project.id;
    // 개인 / 프로젝트 일정을 섞어 오늘 화면에, 상태를 섞어 칸반에 보이게 한다
    events.push(await db.event.create({
      data: { title, description: title, start: new Date(now - 60_000), end: new Date(now + day), status, projectId, ownerId: me.id, assigneeId: projectId && other.id },
    }));
    await db.event.create({
      data: { title, start: new Date(now), end: new Date(now + 3_600_000), rrule: "FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR,SA,SU", projectId: project.id, ownerId: me.id, assigneeId: other.id },
    });
  }
  for (const [i, title] of LONG.entries()) {
    for (const projectId of [null, project.id])
      await db.todo.create({
        data: { title, dueDate: new Date(now + (i - 1) * day), priority: "HIGH", projectId, eventId: projectId && events[0].id, assigneeId: projectId ? other.id : me.id, createdById: me.id },
      });
    for (const projectId of [null, project.id])
      await db.memo.create({
        data: { title, content: `${title}\n${URL_}`, pinned: i === 0, ownerId: me.id, projectId, eventId: projectId && events[0].id },
      });
    await db.notification.create({ data: { userId: me.id, type: "TEST", title, body: title } });
  }
  await db.projectInvite.create({
    data: { projectId: project.id, inviterId: me.id, inviteeId: other.id, email: other.email, role: "EDITOR" },
  });
  // 내가 받은 초대
  const theirs = await db.project.create({ data: { name: "Q".repeat(80), ownerId: other.id, members: { create: { userId: other.id, role: "OWNER" } } } });
  await db.projectInvite.create({ data: { projectId: theirs.id, inviterId: other.id, inviteeId: me.id } });
  return project.id;
}

test.afterAll(() => db.$disconnect());

for (const viewport of [{ width: 390, height: 844 }, { width: 375, height: 812 }]) {
  test(`모바일 ${viewport.width}px: 긴 내용이 있어도 화면 너비를 넘지 않는다`, async ({ page }) => {
    test.setTimeout(120_000);
    await page.setViewportSize(viewport);
    const id = uid();
    const email = `m${id}@e2e.test`;
    await signup(page, "W".repeat(50), email);
    const pid = await seed(email);

    await go(page, "/today");
    await expect(page.getByText(WORD).first()).toBeAttached();
    await check(page, "오늘");
    await page.getByText(WORD).first().click();
    await expect(page.getByRole("dialog").getByLabel("제목")).toBeVisible();
    await check(page, "일정-창");

    await go(page, "/memos");
    await expect(page.getByRole("article")).toHaveCount(LONG.length * 2);
    await check(page, "메모");
    await page.getByRole("article").first().click();
    await page.getByRole("button", { name: "미리보기" }).click();
    await check(page, "메모-창");

    for (const tab of ["overview", "board", "gantt", "todos", "memos", "members"]) {
      await go(page, `/projects/${pid}?tab=${tab}`);
      await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
      await check(page, `프로젝트-${tab}`);
    }
    // 칸반은 자기 상자 안에서만 옆으로 넘기고, 카드 내용은 열 너비를 넘지 않는다
    await go(page, `/projects/${pid}?tab=board`);
    const columns = await page.locator('section[aria-label$=" 열"]').evaluateAll((els) => els.map((el) => el.scrollWidth - el.clientWidth));
    expect.soft(columns, "칸반 열 넘침").toEqual([0, 0, 0, 0]);

    await go(page, "/calendar");
    await expect(page.locator(".fc-event").first()).toBeVisible();
    await check(page, "달력");
    await page.getByRole("button", { name: "프로젝트", exact: true }).click();
    await page.getByRole("button", { name: "필터" }).first().click();
    await page.waitForLoadState("networkidle");
    await check(page, "달력-필터");
    for (const [name, view] of [["일", ".fc-timegrid"], ["목록", ".fc-list"]]) {
      await page.locator(".fc-footer-toolbar").getByRole("button", { name, exact: true }).click();
      await expect(page.locator(view)).toBeVisible();
      await page.waitForLoadState("networkidle");
      await check(page, `달력-${name}`);
    }

    for (const [label, url] of [["검색", "/search?q=e"], ["검색-한글", "/search?q=화면"], ["루틴", "/routines"], ["알림", "/notifications"], ["설정", "/settings"]]) {
      await go(page, url);
      await check(page, label);
    }
  });
}
