import { expect, test } from "@playwright/test";
import { loginAccountRule } from "../src/lib/rate-limit";
import { db } from "./db";
import { go, lastSubject, logout, readCode, signup, submitLogin, uid } from "./helpers";

test("계정 보호 중에는 이메일 인증번호로 이 기기를 등록하고 로그인한다", async ({ page, browser }) => {
  const id = uid();
  const email = `dev${id}@e2e.test`;
  await signup(page, `기기${id}`, email);
  const { id: userId } = await db.user.findUniqueOrThrow({ where: { email }, select: { id: true } });
  await db.rateLimitHit.createMany({ data: Array.from({ length: 50 }, () => ({ key: loginAccountRule(userId).key })) });

  const other = await (await browser.newContext()).newPage();
  await go(other, "/login");
  await submitLogin(other, email, "password123!");
  await expect(other.getByText("이 계정은 잠시 보호 중입니다.", { exact: false })).toBeVisible();
  await expect(other.getByLabel("아이디 또는 이메일")).toHaveValue(email);

  await other.getByRole("button", { name: "인증번호 받기" }).click();
  await expect(other.getByText("계정이 있고 보호 중이면 인증번호를 보냈습니다.", { exact: false })).toBeVisible();
  await expect(other.getByRole("button", { name: /다시 받기 \(\d+초\)/ })).toBeDisabled();
  await expect.poll(() => lastSubject(email)).toContain("새 기기 로그인");
  const code = await readCode(email);

  // 번호가 틀리면 알리고, 같은 번호 요청으로 다시 입력할 수 있다
  await other.getByLabel("인증번호").fill(code === "000000" ? "111111" : "000000");
  await submitLogin(other, email, "password123!");
  await expect(other.getByText("인증번호가 올바르지 않거나 만료되었습니다.", { exact: false })).toBeVisible();
  await expect(other.getByLabel("인증번호")).toHaveValue("");
  await other.getByLabel("인증번호").fill(` ${code} `); // 앞뒤 공백까지 붙여 넣어도 된다
  await expect(other.getByLabel("인증번호")).toHaveValue(code);
  await submitLogin(other, email, "password123!");
  await expect(other).toHaveURL(/\/today/);

  // 등록한 기기는 보호 중이어도 번호 없이 로그인한다
  await logout(other);
  await submitLogin(other, email, "password123!");
  await expect(other).toHaveURL(/\/today/);
});
