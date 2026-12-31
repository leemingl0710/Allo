import { expect, test } from "@playwright/test";
import { addTodo, createProject, go, signup, uid } from "./helpers";

test("팀원 초대 · 권한 · 삭제, 개인 자료 비공개", async ({ browser }) => {
  const id = uid();
  const a = await (await browser.newContext()).newPage();
  const b = await (await browser.newContext()).newPage();
  await signup(a, `소유자${id}`, `a${id}@e2e.test`);
  await signup(b, `팀원${id}`, `b${id}@e2e.test`);

  // B의 개인 메모는 A에게 보이지 않아야 함
  await go(b, "/memos");
  await b.getByRole("button", { name: "새 메모" }).click();
  await b.getByRole("dialog").getByLabel("제목").fill(`비밀${id}`);
  await b.getByRole("dialog").getByRole("button", { name: "저장" }).click();
  await expect(b.getByRole("heading", { name: `비밀${id}` })).toBeVisible();

  const pid = await createProject(a, `공유${id}`);
  await go(a, `/projects/${pid}?tab=members`);
  await a.getByPlaceholder("가입한 사용자의 이메일").fill(`b${id}@e2e.test`);
  await a.getByRole("button", { name: "초대", exact: true }).click();
  await expect(a.getByText("대기 중인 초대")).toBeVisible();
  // 수락하기 전에는 입력한 이메일만 보인다
  await expect(a.getByText(`b${id}@e2e.test`)).toBeVisible();
  await expect(a.getByText(`팀원${id}`)).toHaveCount(0);

  // B가 알림 센터에서 수락
  await go(b, "/notifications");
  await expect(b.getByText(`공유${id}`).first()).toBeVisible();
  await b.getByRole("button", { name: "수락" }).click();
  await expect(b).toHaveURL(new RegExp(`/projects/${pid}`));

  // 편집자: 할 일 추가 가능
  await go(b, `/projects/${pid}?tab=todos`);
  await addTodo(b, `팀할일${id}`);

  // A가 B를 뷰어로 변경 → B는 추가 줄이 없음
  await go(a, `/projects/${pid}?tab=members`);
  await a.getByLabel(`팀원${id} 역할`).selectOption("VIEWER");
  await expect(a.getByText("역할을 변경했습니다.")).toBeVisible();
  await go(b, `/projects/${pid}?tab=todos`);
  await expect(b.getByText(`팀할일${id}`)).toBeVisible();
  await expect(b.getByRole("button", { name: "새 작업" })).toHaveCount(0);

  // A의 통합 검색에 B의 개인 메모가 나오지 않음
  await go(a, `/search?q=${encodeURIComponent(`비밀${id}`)}`);
  await expect(a.getByText("일치하는 프로젝트, 일정, 할 일, 메모가 없습니다.")).toBeVisible();

  // A가 B를 내보냄 → B는 접근 불가
  await go(a, `/projects/${pid}?tab=members`);
  await a.getByRole("button", { name: "내보내기" }).click();
  await expect(a.getByText("팀원을 삭제했습니다.")).toBeVisible();
  const res = await go(b, `/projects/${pid}`);
  expect(res?.status()).toBe(404);
});

test("개인정보 수정 · 회원 탈퇴", async ({ page }) => {
  const id = uid();
  await signup(page, `탈퇴${id}`, `w${id}@e2e.test`);
  await go(page, "/settings");
  await page.getByLabel("이름").fill(`새이름${id}`);
  await page.getByRole("button", { name: "저장", exact: true }).first().click();
  await expect(page.getByText("개인정보를 수정했습니다.")).toBeVisible();
  await page.reload();
  await expect(page.getByLabel("이름")).toHaveValue(`새이름${id}`);

  await page.getByLabel("현재 비밀번호").fill("password123!");
  const nextPassword = page.getByLabel("새 비밀번호").first();
  const change = async (password: string) => {
    await nextPassword.fill(password);
    await page.getByLabel("새 비밀번호 확인").fill(password);
    await page.getByRole("button", { name: "비밀번호 변경" }).click();
  };
  // 새 비밀번호도 가입과 같은 규칙을 지켜야 한다
  await change("newpassword1");
  await expect(page.getByText("비밀번호는 문자, 숫자, 특수문자를 포함해 8~20자로 입력하세요.")).toBeVisible();
  await change("newpassword1!");
  await expect(page.getByText("비밀번호를 변경했습니다.")).toBeVisible();

  await page.getByLabel("비밀번호 확인", { exact: true }).fill("newpassword1!");
  await page.getByLabel("위 내용을 확인했으며 탈퇴에 동의합니다.").check();
  await page.getByRole("button", { name: "탈퇴하기" }).click();
  await expect(page).toHaveURL(/\/login\?withdrawn=1/);

  await page.getByLabel("아이디 또는 이메일").fill(`w${id}@e2e.test`);
  await page.getByLabel("비밀번호").fill("newpassword1!");
  await page.getByRole("button", { name: "로그인" }).click();
  await expect(page.getByText("아이디(이메일) 또는 비밀번호가 올바르지 않습니다.")).toBeVisible();
});
