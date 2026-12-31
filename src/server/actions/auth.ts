"use server";

import { AuthError, CredentialsSignin } from "next-auth";
import { randomUUID } from "node:crypto";
import { headers } from "next/headers";
import { after } from "next/server";
import { liveUserId, LoginLimitedError, signIn, signOutByUser } from "@/auth";
import { db } from "@/lib/db";
import { Prisma } from "@prisma/client";
import { codeSchema, emailSchema, loginSchema, signupSchema, usernameSchema } from "@/lib/validators";
import { checkCode, consumeCode, issueCode, openLoginRequest, sendStatus, VerificationError } from "@/lib/verification";
import { run, UserError } from "../action-utils";
import { takeAttempt } from "../attempts";
import { mailConfigured, sendsRealMail } from "@/lib/email";
import { errorLabel } from "@/lib/error-label";
import { hashPassword } from "@/lib/password-hash";
import { checkFailureLimit, clientIp, loginAccountRule, loginCodeRules, MAIL_DOWN_MESSAGE, serviceMailRules, usernameRules } from "@/lib/rate-limit";
import { activeInvite, isJoinPath } from "@/lib/company";
import { z } from "zod";

export type FormState = { error?: string } | undefined;
/** needsCode: 계정 보호 중이라 이메일 인증번호가 필요하다. login은 다시 입력하지 않게 돌려주는 값 */
export type LoginState = { error?: string; needsCode?: boolean; login?: string } | undefined;

/** 아이디 중복 확인. 사용할 수 있으면 정규화된 아이디를 돌려준다 */
export async function checkUsername(rawUsername: string) {
  return run(async () => {
    const username = usernameSchema.parse(rawUsername);
    const { limited } = await takeAttempt(usernameRules({ ip: clientIp(await headers()), realMail: sendsRealMail() }));
    if (limited !== null) throw new UserError(limited);
    if (await db.user.findUnique({ where: { username }, select: { id: true } })) throw new UserError("이미 사용 중인 아이디입니다.");
    return username;
  });
}

/** 가입할 이메일로 인증번호 발송 */
export async function requestSignupCode(rawEmail: string) {
  return run(async () => {
    const email = emailSchema.parse(rawEmail);
    if (await db.user.findUnique({ where: { email }, select: { id: true } })) throw new UserError("이미 가입된 이메일입니다.");
    return issueCode(email, "SIGNUP");
  });
}

/** 응답 뒤에 보낸 가입 인증 메일의 발송 결과 (보내는 중 / 보냄 / 실패). id는 requestSignupCode가 돌려준 값 */
export async function signupCodeStatus(id: string) {
  return run(async () => sendStatus(z.string().min(1).max(64).parse(id), "SIGNUP"));
}

/** 인증번호 확인 (소모하지 않음 — 가입 완료 때 다시 확인 후 소모) */
export async function verifySignupCode(rawEmail: string, rawCode: string) {
  return run(async () => {
    await checkCode(emailSchema.parse(rawEmail), "SIGNUP", codeSchema.parse(rawCode));
  });
}

/** 가입 직전에 초대가 꺼졌거나 다시 만들어졌으면 합류시키지 않는다 */
async function stillInvited(tx: Prisma.TransactionClient, code: string) {
  const c = await tx.company.findUnique({ where: activeInvite(code), select: { id: true } });
  if (!c) throw new InviteGoneError();
  return c.id;
}
class InviteGoneError extends Error {}

/** 인증된 이메일로 계정 생성 */
export async function signupAction(_: FormState, form: FormData): Promise<FormState> {
  const parsed = signupSchema.safeParse(Object.fromEntries(form));
  if (!parsed.success) return { error: parsed.error.issues[0].message };
  const { username, name, email, password, code, accountType, companyName, invite } = parsed.data;
  // 초대 링크로 가입: 가입하면서 그 회사에 합류. 링크가 꺼졌으면 가입 전에 알려 준다
  const invited = invite ? await db.company.findUnique({ where: activeInvite(invite), select: { id: true } }) : null;
  if (invite && !invited) return { error: "초대 링크가 만료되었거나 꺼져 있습니다. 회사 관리자에게 새 링크를 받으세요." };
  try {
    // 아이디·이메일 중복은 인증번호를 확인한 뒤에 알린다
    const verificationId = await checkCode(email, "SIGNUP", code);
    if (await db.user.findUnique({ where: { username }, select: { id: true } })) return { error: "이미 사용 중인 아이디입니다." };
    if (await db.user.findUnique({ where: { email }, select: { id: true } })) return { error: "이미 가입된 이메일입니다." };
    const passwordHash = await hashPassword(password);
    // 계정 생성과 인증번호 소모를 함께 처리: 생성이 실패하면 인증번호도 그대로 남는다
    await db.$transaction(async (tx) => {
      await tx.user.create({
        data: {
          username,
          name,
          email,
          passwordHash,
          emailVerifiedAt: new Date(),
          // 회사로 가입하면 새 회사를 만들고 그 관리자가 된다. 초대 링크로 가입하면 그 회사 구성원
          ...(accountType === "COMPANY"
            ? { isCompanyAdmin: true, company: { create: { name: companyName } } }
            : invited
              ? { companyId: await stillInvited(tx, invite) }
              : {}),
          // 알림 센터에도 가입 완료 알림을 남긴다
          notifications: {
            create: { type: "WELCOME", title: "회원가입이 완료되었습니다", body: `${name}님, Allo에 오신 걸 환영해요!`, link: "/today" },
          },
        },
      });
      await consumeCode(tx, verificationId);
    });
  } catch (e) {
    if (e instanceof VerificationError) return { error: e.message };
    if (e instanceof InviteGoneError) return { error: "초대 링크가 만료되었거나 꺼져 있습니다. 회사 관리자에게 새 링크를 받으세요." };
    // 확인과 생성 사이에 같은 아이디·이메일이 먼저 가입한 경우
    if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002") return { error: "이미 사용 중인 아이디 또는 이메일입니다." };
    throw e;
  }
  // ?welcome=1 → 첫 화면에서 가입 완료 안내를 띄운다 (WelcomeNotice)
  try {
    await signIn("credentials", { login: email, password, redirectTo: "/today?welcome=1" });
  } catch (e) {
    if (e instanceof AuthError) return { error: "가입은 완료되었습니다. 잠시 후 로그인 화면에서 로그인해 주세요." };
    throw e;
  }
}

/**
 * 계정 보호 중에 새 기기를 등록할 인증번호를 계정 이메일로 보낸다. 돌려준 id는 로그인할 때 번호와 함께 낸다.
 * down은 지금 새 메일을 보낼 수 없다는 안내다 (이미 받은 번호는 그때도 쓸 수 있다).
 * 계정이 있는지, 보호 중인지에 따라 응답이 달라지지 않게 확인과 발송은 응답 뒤에 하고 결과는 기록에만 남긴다.
 */
export async function requestLoginCode(rawLogin: string) {
  return run(async () => {
    const login = loginSchema.shape.login.parse(rawLogin);
    const { limited } = await takeAttempt(loginCodeRules({ ip: clientIp(await headers()), realMail: sendsRealMail() }));
    if (limited !== null) throw new UserError(limited);
    // 메일을 보낼 수 없는 상태는 계정과 상관없으므로 바로 알린다
    const down = mailConfigured() ? await checkFailureLimit(db, serviceMailRules(sendsRealMail())) : MAIL_DOWN_MESSAGE;
    const id = randomUUID();
    after(async () => {
      try {
        const user = await db.user.findUnique({
          where: login.includes("@") ? { email: login } : { username: login },
          select: { id: true, email: true },
        });
        if (!user) return;
        const issued =
          (await checkFailureLimit(db, [loginAccountRule(user.id)])) &&
          (await issueCode(user.email, "LOGIN_DEVICE", undefined, id).catch((e) =>
            // 재요청 대기나 발송 한도에 걸린 것은 화면에 알리지 않는다
            console.warn("새 기기 로그인 인증번호를 새로 보내지 않음", e instanceof VerificationError ? e.message : errorLabel(e)),
          ));
        // 새로 보내지 않았으면 이미 보낸 번호를 쓸 수 있게 요청만 적어 둔다
        if (!issued) await openLoginRequest(id, user.email);
      } catch (e) {
        console.error("새 기기 로그인 인증번호 발급 실패", errorLabel(e));
      }
    });
    return { id, down };
  });
}

export async function loginAction(_: LoginState, form: FormData): Promise<LoginState> {
  const login = String(form.get("login") ?? "");
  const code = String(form.get("code") ?? "");
  try {
    await signIn("credentials", {
      login,
      password: String(form.get("password") ?? ""),
      code,
      codeId: String(form.get("codeId") ?? ""),
      redirectTo: isJoinPath(String(form.get("next") ?? "")) ? String(form.get("next")) : "/today",
    });
  } catch (e) {
    // 인증번호를 넣고 비밀번호만 틀렸으면 같은 번호로 다시 해 볼 수 있게 인증번호 칸을 그대로 둔다
    const retry = code ? { needsCode: true, login } : {};
    if (e instanceof LoginLimitedError) return { error: e.notice, ...(e.needsCode ? { needsCode: true, login } : retry) };
    if (e instanceof CredentialsSignin) return { error: "아이디(이메일) 또는 비밀번호가 올바르지 않습니다.", ...retry };
    // 확인하지 못한 경우(DB 오류, 횟수 제한 확인의 대기 시간 초과 등)는 틀렸다고 하지 않는다
    if (e instanceof AuthError) return { error: "지금은 로그인을 처리할 수 없습니다. 잠시 후 다시 시도해 주세요.", ...retry };
    throw e;
  }
}

export async function logoutAction() {
  // 확인하지 못해도 로그아웃은 한다. 이때는 임시저장을 남긴다 (기한이 지나면 지워진다)
  const userId = await liveUserId().catch((e) => {
    console.error("로그아웃할 세션 확인 실패", errorLabel(e));
    return null;
  });
  await signOutByUser({ userId, redirectTo: "/login" });
}
