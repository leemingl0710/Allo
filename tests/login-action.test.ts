import { AuthError, CredentialsSignin } from "@auth/core/errors";
import { beforeEach, expect, it, vi } from "vitest";

const signIn = vi.hoisted(() => vi.fn());
vi.mock("server-only", () => ({}));
vi.mock("next-auth", () => import("@auth/core/errors")); // next-auth는 vitest에서 next/server를 찾지 못한다
vi.mock("@/lib/db", () => ({ db: {} }));
vi.mock("@/auth", async () => {
  const { CredentialsSignin } = await import("@auth/core/errors");
  class LoginLimitedError extends CredentialsSignin {
    constructor(readonly notice: string) {
      super();
    }
  }
  return { signIn, signOutByUser: vi.fn(), liveUserId: vi.fn(), LoginLimitedError };
});

const login = async (error: Error, form = new FormData()) => {
  signIn.mockRejectedValue(error);
  const { loginAction } = await import("@/server/actions/auth");
  return loginAction(undefined, form);
};

beforeEach(() => {
  signIn.mockReset();
});

it("비밀번호가 틀렸을 때만 틀렸다고 알리고, 확인하지 못했으면 다시 시도하라고 알린다", async () => {
  expect(await login(new CredentialsSignin())).toEqual({ error: "아이디(이메일) 또는 비밀번호가 올바르지 않습니다." });
  expect(await login(new AuthError("db"))).toEqual({ error: "지금은 로그인을 처리할 수 없습니다. 잠시 후 다시 시도해 주세요." });
});

it("인증번호를 냈으면 비밀번호가 틀렸거나 확인하지 못했을 때도 인증번호 칸을 그대로 둔다", async () => {
  const form = new FormData();
  form.set("login", "me");
  form.set("code", "123456");
  for (const e of [new CredentialsSignin(), new AuthError("db")]) expect(await login(e, form)).toMatchObject({ needsCode: true, login: "me" });
});

it("횟수 제한에 걸리면 기다릴 시간을 알린다", async () => {
  const { LoginLimitedError } = await import("@/auth");
  expect(await login(new LoginLimitedError("10분 후에"))).toEqual({ error: "10분 후에" });
});
