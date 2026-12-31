import { expect, test } from "@playwright/test";
import { createProject, go, signup, uid } from "./helpers";

test("주소의 매개변수가 겹치거나 잘못돼도 화면이 열린다", async ({ page }) => {
  const id = uid();
  await signup(page, `주소${id}`, `s${id}@e2e.test`);
  const project = await createProject(page, `주소${id}`);
  const opens = async (url: string, heading: string) => {
    expect((await go(page, url))?.status(), url).toBe(200);
    await expect(page.getByRole("heading", { name: heading }), url).toBeVisible();
    await expect(page.getByText("Application error"), url).toHaveCount(0);
  };
  await opens("/search?q=a&q=b", "검색어를 입력하세요");
  await opens("/search?q=%00", "검색어를 입력하세요");
  await opens(`/search?q=${encodeURIComponent(`주소${id}`)}`, `'주소${id}' 검색 결과 1건`);
  await opens("/memos?q=%00", "메모");
  for (const q of ["tab=memos&kind=BAD", "tab=memos&kind=NOTE&kind=LINK", "tab=memos&q=a&q=b", "tab=memos&q=%00"]) {
    await opens(`/projects/${project}?${q}`, `주소${id}`);
    await expect(page.getByRole("button", { name: /메모/ }).first(), q).toBeVisible();
  }
  await opens(`/projects/${project}?tab=memos&tab=board`, `주소${id}`);
  await expect(page.getByText("다가오는 일정")).toBeVisible(); // 쓸 수 없는 탭이면 개요
});
