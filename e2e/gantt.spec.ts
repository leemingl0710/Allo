import { expect, test } from "@playwright/test";
import { createProject, go, signup, uid } from "./helpers";

test("프로젝트 간트차트: 끌어서 일정 만들기 · 기간 옮기기", async ({ page }) => {
  const id = uid();
  await signup(page, `간트${id}`, `g${id}@e2e.test`);
  const pid = await createProject(page, `간트프로젝트${id}`);

  // 예전 '달력' 탭 주소는 간트차트로 연결된다
  await go(page, `/projects/${pid}?tab=calendar`);
  await expect(page.getByRole("link", { name: "간트차트" })).toHaveClass(/border-brand-600/);
  await expect(page.getByRole("link", { name: "달력", exact: true })).toHaveCount(1); // 사이드바의 메인 달력만 남는다

  // '+ 새 일정' 줄을 3일 끌면 종일 일정 등록 창이 열린다
  const scroller = (await page.getByLabel("간트차트").boundingBox())!;
  const lane = (await page.getByLabel("끌어서 새 일정 기간 선택").boundingBox())!;
  const x = scroller.x + scroller.width * 0.6;
  const y = lane.y + lane.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + 22 * 2, y, { steps: 5 }); // '주' 단계: 하루 22px
  await page.mouse.up();
  const dlg = page.getByRole("dialog");
  await expect(dlg.getByLabel("종일")).toBeChecked();
  await dlg.getByLabel("제목").fill(`막대${id}`);
  await dlg.getByRole("button", { name: "추가" }).click();
  await expect(dlg).toBeHidden();

  const bar = page.getByRole("button", { name: new RegExp(`^막대${id} \\d`) });
  await expect(bar).toBeVisible();
  const before = await bar.getAttribute("aria-label");
  expect(before).toContain("~"); // 여러 날 일정

  // 막대를 이틀 뒤로 끌면 기간이 바뀐다
  const b = (await bar.boundingBox())!;
  await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2);
  await page.mouse.down();
  await page.mouse.move(b.x + b.width / 2 + 44, b.y + b.height / 2, { steps: 5 });
  await page.mouse.up();
  await expect(page.getByText("기간을 변경했습니다.")).toBeVisible();
  await expect(bar).not.toHaveAttribute("aria-label", before!);

  // 막대를 누르면 수정 창이 열린다
  await bar.click();
  await expect(page.getByRole("dialog").getByLabel("제목")).toHaveValue(`막대${id}`);
});
