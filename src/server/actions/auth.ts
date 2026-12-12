"use server";

import bcrypt from "bcryptjs";
import { AuthError } from "next-auth";
import { signIn, signOut } from "@/auth";
import { db } from "@/lib/db";
import { codeSchema, emailSchema, signupSchema } from "@/lib/validators";
import { checkCode, issueCode, VerificationError } from "@/lib/verification";
import { run, UserError } from "../action-utils";

export type FormState = { error?: string } | undefined;

/** 1단계: 가입할 이메일로 인증번호 발송 */
export async function requestSignupCode(rawEmail: string) {
  return run(async () => {
    const email = emailSchema.parse(rawEmail);
    if (await db.user.findUnique({ where: { email }, select: { id: true } })) throw new UserError("이미 가입된 이메일입니다.");
    await issueCode(email, "SIGNUP");
  });
}

/** 2단계: 인증번호 확인 (소모하지 않음 — 가입 완료 때 다시 확인 후 소모) */
export async function verifySignupCode(rawEmail: string, rawCode: string) {
  return run(async () => {
    await checkCode(emailSchema.parse(rawEmail), "SIGNUP", codeSchema.parse(rawCode));
  });
}

/** 3단계: 인증된 이메일로 계정 생성 */
export async function signupAction(_: FormState, form: FormData): Promise<FormState> {
  const parsed = signupSchema.safeParse(Object.fromEntries(form));
  if (!parsed.success) return { error: parsed.error.issues[0].message };
  const { name, email, password, code } = parsed.data;
  if (await db.user.findUnique({ where: { email } })) return { error: "이미 가입된 이메일입니다." };
  try {
    await checkCode(email, "SIGNUP", code, { consume: true });
  } catch (e) {
    if (e instanceof VerificationError) return { error: e.message };
    throw e;
  }
  await db.user.create({
    data: { name, email, passwordHash: await bcrypt.hash(password, 10), emailVerifiedAt: new Date() },
  });
  await signIn("credentials", { email, password, redirectTo: "/today" });
}

export async function loginAction(_: FormState, form: FormData): Promise<FormState> {
  try {
    await signIn("credentials", {
      email: String(form.get("email") ?? "").toLowerCase(),
      password: String(form.get("password") ?? ""),
      redirectTo: "/today",
    });
  } catch (e) {
    if (e instanceof AuthError) return { error: "이메일 또는 비밀번호가 올바르지 않습니다." };
    throw e;
  }
}

export async function logoutAction() {
  await signOut({ redirectTo: "/login" });
}
