import { expect, test } from "@playwright/test";
import { createProject, go, signup, uid } from "./helpers";

test("프로젝트 · 일정 · 할 일 · 메모 · 검색 · 루틴", async ({ page }) => {
  const id = uid();
  await signup(page, `사용자${id}`, `u${id}@e2e.test`);
  const pid = await createProject(page, `프로젝트${id}`);

  // 할 일 추가 → 완료 → 진행도 반영
  await go(page, `/projects/${pid}?tab=todos`);
  await page.getByLabel("할 일", { exact: true }).fill(`할일${id}`);
  await page.getByRole("button", { name: "추가", exact: true }).click();
  await expect(page.getByText(`할일${id}`)).toBeVisible();
  await page.getByLabel(`할일${id} 완료`).check();
  await go(page, `/projects/${pid}?tab=overview`);
  await expect(page.getByText("할 일 1/1 완료")).toBeVisible();

  // 일정 보드: 일정 추가 → 드래그로 상태 변경
  await go(page, `/projects/${pid}?tab=board`);
  await page.getByRole("button", { name: "일정 추가" }).click();
  const dlg = page.getByRole("dialog");
  await dlg.getByLabel("제목").fill(`일정${id}`);
  await dlg.getByRole("button", { name: "추가" }).click();
  await expect(dlg).toBeHidden();
  const card = page.getByText(`일정${id}`);
  await expect(card).toBeVisible();
  await card.dragTo(page.getByRole("region", { name: "QA 열" }));
  await expect(page.getByText("'QA'(으)로 변경했습니다.")).toBeVisible();
  await go(page, `/projects/${pid}?tab=overview`);
  await expect(page.getByText("일정 0/1 완료")).toBeVisible();

  // 일정에 연결된 메모
  await go(page, `/projects/${pid}?tab=memos`);
  await page.getByRole("button", { name: "새 메모" }).click();
  const m = page.getByRole("dialog");
  await m.getByLabel("제목").fill(`회고${id}`);
  await m.getByLabel("종류").selectOption("RETRO");
  await m.getByLabel("연결 일정").selectOption({ label: `일정${id}` });
  await m.getByRole("textbox", { name: "" }).last().fill(`키워드${id} 참고 https://example.com`);
  await m.getByRole("button", { name: "저장" }).click();
  await expect(page.getByRole("heading", { name: `회고${id}` })).toBeVisible();

  // 독립 메모 + 고정
  await go(page, "/memos");
  await page.getByRole("button", { name: "새 메모" }).click();
  await page.getByRole("dialog").getByLabel("제목").fill(`독립메모${id}`);
  await page.getByRole("dialog").getByLabel("상단에 고정").check();
  await page.getByRole("dialog").getByRole("button", { name: "저장" }).click();
  await expect(page.getByText("고정됨")).toBeVisible();

  // 메모 검색
  await page.getByLabel("메모 검색").fill(`키워드${id}`);
  await page.getByLabel("메모 검색").press("Enter");
  await expect(page.getByRole("heading", { name: `회고${id}` })).toBeVisible();
  await expect(page.getByRole("heading", { name: `독립메모${id}` })).toBeHidden();

  // 통합 검색
  await page.getByLabel("통합 검색").fill(id);
  await page.getByLabel("통합 검색").press("Enter");
  await expect(page).toHaveURL(/\/search\?q=/);
  for (const g of ["프로젝트", "일정", "할 일", "메모"]) await expect(page.getByRole("heading", { name: new RegExp(`^${g}`) })).toBeVisible();

  // 루틴 등록 → 달력에 표시
  await go(page, "/routines");
  await page.getByRole("button", { name: "루틴 추가" }).click();
  const r = page.getByRole("dialog");
  await r.getByLabel("제목").fill(`루틴${id}`);
  for (const d of ["월", "화", "수", "목", "금", "토", "일"]) await r.getByRole("button", { name: d, exact: true }).click();
  await r.getByRole("button", { name: "추가" }).click();
  await expect(page.getByText(`루틴${id}`)).toBeVisible();
  await expect(page.getByText("매주 월·화·수·목·금·토·일")).toBeVisible();

  await go(page, "/calendar");
  const personalEvent = page.locator(".fc-event", { hasText: `루틴${id}` });
  const projectEvent = page.locator(".fc-event", { hasText: `일정${id}` });
  const scope = page.getByRole("group", { name: "일정 범위" });
  await expect(personalEvent.first()).toBeVisible();
  await expect(projectEvent).toBeVisible();
  await scope.getByRole("button", { name: "개인", exact: true }).click();
  await expect(projectEvent).toHaveCount(0);
  await expect(personalEvent.first()).toBeVisible();
  await scope.getByRole("button", { name: "프로젝트", exact: true }).click();
  await expect(personalEvent).toHaveCount(0);
  await expect(projectEvent).toBeVisible();
  await page.getByRole("button", { name: `프로젝트${id}`, exact: true }).click();
  await page.reload();
  await expect(scope.getByRole("button", { name: "프로젝트", exact: true })).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByRole("button", { name: `프로젝트${id}`, exact: true })).toHaveAttribute("aria-pressed", "true");
  await expect(projectEvent).toBeVisible();
  await expect(personalEvent).toHaveCount(0);
  await scope.getByRole("button", { name: "전체", exact: true }).click();
  await expect(personalEvent.first()).toBeVisible();
  await expect(projectEvent).toBeVisible();
  // 상태 필터: 완료만 보면 루틴(시작 전)은 숨겨짐
  await page.getByRole("button", { name: "완료" }).click();
  await expect(page.locator(".fc-event", { hasText: `루틴${id}` })).toHaveCount(0);
  await page.getByRole("button", { name: "필터 초기화" }).click();
  await expect(page.locator(".fc-event", { hasText: `루틴${id}` }).first()).toBeVisible();

  // 오늘 화면
  await go(page, "/today");
  await expect(page.getByText(`루틴${id}`)).toBeVisible();

  // 프로젝트 삭제
  await go(page, `/projects/${pid}`);
  await page.getByRole("button", { name: "삭제" }).click();
  await expect(page).toHaveURL(/\/today/);
  await expect(page.getByRole("link", { name: `프로젝트${id}` })).toHaveCount(0);
});
