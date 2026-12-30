import { expect, test } from "@playwright/test";
import { db } from "./db";
import { createProject, go, signup, uid } from "./helpers";

test.afterAll(() => db.$disconnect());

test("메모 목록: 더 보기로 끝까지 보고, 열면 본문 전체가 나온다", async ({ page }) => {
  const id = uid();
  const email = `p${id}@e2e.test`;
  await signup(page, `쪽${id}`, email);
  const me = await db.user.findUniqueOrThrow({ where: { email } });
  const tail = `본문끝${id}`;
  const base = Date.now() - 86_400_000;
  // 0번이 가장 오래됐다. 수정 시각이 같은 메모를 섞어 페이지 사이에 빠지거나 겹치지 않는지 본다
  await db.memo.createMany({
    data: Array.from({ length: 95 }, (_, i) => ({
      title: `메모${id}-${i}`,
      content: `${"긴 본문입니다. ".repeat(100)}${tail}-${i}`,
      ownerId: me.id,
      updatedAt: new Date(base + Math.floor(i / 10) * 1000),
    })),
  });

  await go(page, "/memos");
  const cards = page.getByRole("article");
  await expect(cards).toHaveCount(40);
  await expect(page.getByText(tail)).toHaveCount(0);
  const more = page.getByRole("button", { name: "더 보기" });
  await more.click();
  await expect(cards).toHaveCount(80);
  await more.click();
  await expect(cards).toHaveCount(95);
  await expect(more).toHaveCount(0);
  expect(new Set(await cards.getByRole("heading").allTextContents()).size).toBe(95);

  // 뒤쪽 메모를 고정해도 펼친 목록은 그대로이고, 그 메모만 맨 위로 온다
  const oldest = cards.filter({ has: page.getByRole("heading", { name: `메모${id}-0`, exact: true }) });
  await oldest.hover();
  await oldest.getByRole("button", { name: "상단 고정" }).click();
  await expect(cards.first().getByRole("heading")).toHaveText(`메모${id}-0`);
  await expect(cards).toHaveCount(95);

  // 열면 전체 본문. 고치지 않고 저장해도 본문이 잘리지 않는다
  await oldest.click();
  const dlg = page.getByRole("dialog");
  await expect(dlg.getByRole("textbox").last()).toHaveValue(new RegExp(`${tail}-0$`));
  await dlg.getByRole("button", { name: "저장" }).click();
  await expect(dlg).toHaveCount(0);
  expect((await db.memo.findFirstOrThrow({ where: { ownerId: me.id, title: `메모${id}-0` } })).content).toMatch(new RegExp(`${tail}-0$`));

  // 뒤쪽을 다시 읽지 못하면 빠진 메모를 숨기지 않고 접어서 '더 보기'로 다시 읽게 한다
  await expect(cards).toHaveCount(95);
  await page.waitForLoadState("networkidle");
  let posts = 0;
  await page.route("**/memos*", (r) => (r.request().method() === "POST" && ++posts === 2 ? r.abort() : r.continue()));
  await oldest.hover();
  await oldest.getByRole("button", { name: "고정 해제" }).click();
  await expect(page.getByText("메모를 더 불러오지 못했습니다.", { exact: false })).toBeVisible();
  await expect(cards).toHaveCount(40);
  await page.unroute("**/memos*");
  await more.click();
  await more.click();
  await expect(cards).toHaveCount(95);

  // 검색 결과에서 열면 목록 첫 페이지에 없는 메모도 열린다
  const old = await db.memo.findFirstOrThrow({ where: { ownerId: me.id, title: `메모${id}-1` } });
  await go(page, `/memos?open=${old.id}`);
  await expect(dlg.getByLabel("제목")).toHaveValue(`메모${id}-1`);
  await dlg.getByRole("button", { name: "닫기" }).last().click();
  await expect(page).not.toHaveURL(/open=/);
});

test("메모: 보기 권한만 있으면 읽기 전용으로 열리고, 다른 사람의 개인 메모는 열리지 않는다", async ({ page }) => {
  const id = uid();
  const email = `v${id}@e2e.test`;
  await signup(page, `뷰어${id}`, email);
  const me = await db.user.findUniqueOrThrow({ where: { email } });
  const other = await db.user.create({ data: { email: `o${id}@e2e.test`, passwordHash: "-", name: `주인${id}` } });
  const project = await db.project.create({
    data: { name: `공유${id}`, ownerId: other.id, members: { create: [{ userId: other.id, role: "OWNER" }, { userId: me.id, role: "VIEWER" }] } },
  });
  const content = `${"가".repeat(500)}끝${id}`;
  await db.memo.create({ data: { title: `공유메모${id}`, content, ownerId: other.id, projectId: project.id } });
  const secret = await db.memo.create({ data: { title: `비밀${id}`, content, ownerId: other.id } });

  await go(page, `/projects/${project.id}?tab=memos`);
  await page.getByRole("article").click();
  const dlg = page.getByRole("dialog");
  await expect(dlg.getByText(`끝${id}`)).toBeVisible();
  await expect(dlg.getByRole("button", { name: "저장" })).toHaveCount(0);

  await go(page, `/memos?open=${secret.id}`);
  await expect(page.getByText("메모가 삭제되었거나 볼 권한이 없습니다.")).toBeVisible();
  await expect(page).not.toHaveURL(/open=/);
  await expect(dlg).toHaveCount(0);
});

test("프로젝트: 완료 항목 더 보기, 일정 설명은 창을 열 때 읽는다", async ({ page }) => {
  const id = uid();
  const email = `d${id}@e2e.test`;
  await signup(page, `완료${id}`, email);
  const me = await db.user.findUniqueOrThrow({ where: { email } });
  const pid = await createProject(page, `완료프로젝트${id}`);
  const start = new Date();
  const end = new Date(start.getTime() + 3_600_000);
  await db.event.createMany({
    data: Array.from({ length: 35 }, (_, i) => ({ title: `끝난일정${i}`, start, end, status: "DONE" as const, projectId: pid, ownerId: me.id })),
  });
  const event = await db.event.create({ data: { title: `설명일정${id}`, description: `원래설명${id}`, start, end, projectId: pid, ownerId: me.id } });
  await db.todo.createMany({
    data: Array.from({ length: 35 }, (_, i) => ({ title: `끝난일${i}`, done: true, doneAt: new Date(start.getTime() - i * 1000), projectId: pid, createdById: me.id })),
  });

  await go(page, `/projects/${pid}`);
  await expect(page.getByText("할 일 35/35 완료 · 일정 35/36 완료")).toBeVisible();

  // 보드: 완료 열은 30개 + 더 보기, 머리글 숫자는 전체
  await go(page, `/projects/${pid}?tab=board`);
  const done = page.getByRole("region", { name: "완료 열" });
  await expect(done.getByText("35", { exact: true })).toBeVisible();
  await expect(done.getByText(/^끝난일정/)).toHaveCount(30);
  await done.getByRole("button", { name: "더 보기 (5개 남음)" }).click();
  await expect(done.getByText(/^끝난일정/)).toHaveCount(35);
  await expect(done.getByRole("button", { name: /더 보기/ })).toHaveCount(0);

  // 설명을 읽은 뒤 제목만 고쳐도 설명이 지워지지 않는다
  await page.getByText(`설명일정${id}`).click();
  const dlg = page.getByRole("dialog");
  await expect(dlg.getByLabel("설명")).toHaveValue(`원래설명${id}`);
  await dlg.getByLabel("제목").fill(`고친일정${id}`);
  await dlg.getByRole("button", { name: "저장" }).click();
  await expect(dlg).toBeHidden();
  expect(await db.event.findUniqueOrThrow({ where: { id: event.id } })).toMatchObject({ title: `고친일정${id}`, description: `원래설명${id}` });

  // 완료로 옮긴 카드는 잘리지 않고 완료 열 맨 위에 온다
  await go(page, `/projects/${pid}?tab=board`);
  await page.getByText(`고친일정${id}`).dragTo(done, { targetPosition: { x: 60, y: 20 } });
  await expect(done.getByText(`고친일정${id}`)).toBeVisible();

  // 할 일: 완료 탭도 30개 + 더 보기. 완료를 풀면 바로 빠진다
  await go(page, `/projects/${pid}?tab=todos`);
  await page.getByRole("button", { name: "완료 35" }).click();
  await expect(page.getByText(/^끝난일\d/)).toHaveCount(30);
  await page.getByRole("button", { name: "더 보기 (5개 남음)" }).click();
  await expect(page.getByText(/^끝난일\d/)).toHaveCount(35);
  await page.getByLabel("끝난일34 완료").uncheck();
  await expect(page.getByRole("button", { name: "완료 34" })).toBeVisible();
  await expect(page.getByText(/^끝난일\d/)).toHaveCount(34);
});
