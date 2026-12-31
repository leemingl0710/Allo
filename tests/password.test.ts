import { describe, expect, it } from "vitest";
import { isSignupPassword, SIGNUP_PASSWORD_MESSAGE } from "@/lib/password";
import { signupPasswordSchema } from "@/lib/validators";

describe("가입용 비밀번호 규칙", () => {
  it.each([
    ["password1!", true],
    ["aB3$aB3$", true], // 8자
    ["a1!".padEnd(20, "x"), true], // 20자
    ["비밀번호ab12", true], // 한글은 특수문자로 친다
    ["", false],
    ["a1!aaaa", false], // 7자
    ["a1!".padEnd(21, "x"), false], // 21자
    ["password!!", false], // 숫자 없음
    ["12345678!", false], // 문자 없음
    ["password12", false], // 특수문자 없음
    ["pass word1!", false], // 공백
  ])("%j → %s (화면과 서버가 같은 답)", (password, ok) => {
    expect(isSignupPassword(password)).toBe(ok);
    const parsed = signupPasswordSchema.safeParse(password);
    expect(parsed.success).toBe(ok);
    if (!parsed.success) expect(parsed.error.issues.map((i) => i.message)).toEqual([SIGNUP_PASSWORD_MESSAGE]);
  });
});
