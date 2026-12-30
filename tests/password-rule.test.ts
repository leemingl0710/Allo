import { describe, expect, it } from "vitest";
import { changePasswordSchema, signupPasswordSchema } from "@/lib/validators";

const change = (newPassword: string) => changePasswordSchema.safeParse({ currentPassword: "x", newPassword });
const signup = (password: string) => signupPasswordSchema.safeParse(password);

describe("새로 정하는 비밀번호", () => {
  it.each(["password123!", "비밀번호는a1!", "aB3$aB3$"])("가입과 변경 모두 받는다: %s", (pw) => {
    expect(signup(pw).success).toBe(true);
    expect(change(pw).success).toBe(true);
  });

  it.each(["aaaaaaaa", "password123", "a1!a1!a", `a1!${"가".repeat(24)}`, "pass word1!"])("가입과 변경 모두 거절하고 같은 안내를 준다: %s", (pw) => {
    expect(change(pw).error?.issues[0].message).toBe("비밀번호는 문자, 숫자, 특수문자를 포함해 8~20자로 입력하세요.");
    expect(signup(pw).error?.issues[0].message).toBe(change(pw).error?.issues[0].message);
  });

  it("받아들이는 가장 긴 비밀번호도 bcrypt가 쓰는 72바이트를 넘지 않는다", () => {
    const longest = `a1${"가".repeat(18)}`;
    expect(signup(longest).success).toBe(true);
    expect(new TextEncoder().encode(longest).length).toBeLessThanOrEqual(72);
  });
});
