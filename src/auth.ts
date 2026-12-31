import { cache } from "react";
import NextAuth, { CredentialsSignin, type Session } from "next-auth";
import Credentials from "next-auth/providers/credentials";
import bcrypt from "bcryptjs";
import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";
import { authConfig } from "./auth.config";
import { db } from "@/lib/db";
import { sendsRealMail } from "@/lib/email";
import { KNOWN_DEVICE_COOKIE, KNOWN_DEVICE_MAX_AGE, knownDeviceId, knownDeviceValue, readKnownDevice } from "@/lib/known-device";
import { LOGGED_OUT_USER_COOKIE } from "@/lib/memo-drafts";
import { clientIp, loginAccountRule, loginByCodeRules, loginCodeAccountRule, loginRules } from "@/lib/rate-limit";
import { addSignedOut, reissuedSessionCookies, RENEWED_SESSION_COOKIE, sessionId, sessionToken, sessionVersionOf, SIGNED_OUT_COOKIE, SIGNED_OUT_MAX_AGE } from "@/lib/signed-out";
import { loginSchema } from "@/lib/validators";
import { checkLoginCode, consumeLoginCode } from "@/lib/verification";
import { takeAttempt } from "@/server/attempts";

/** 계정이 없을 때 대신 비교하는 해시. 어떤 비밀번호인지는 아무도 모르고, 비용(10)은 실제 해시와 같다 */
const DUMMY_HASH = "$2b$10$On6VUE9LQSUGv5sNckojuuk8bq02MQpRVvMr2r5eGu0gx2kcRKcIq";

/** 로그인 시도 횟수를 넘겼다. notice는 화면에 보여 줄 안내, needsCode는 이메일 인증번호로 이 기기를 등록하면 로그인할 수 있는지 */
export class LoginLimitedError extends CredentialsSignin {
  code = "limited";
  constructor(
    readonly notice: string,
    readonly needsCode = false,
  ) {
    super();
  }
}

const WRONG_CODE_MESSAGE = "인증번호가 올바르지 않거나 만료되었습니다. 다시 확인하거나 새 인증번호를 받아 주세요.";

const nextAuth = NextAuth({
  ...authConfig,
  providers: [
    Credentials({
      credentials: { login: {}, password: {}, code: {}, codeId: {} },
      async authorize(raw, request) {
        const parsed = loginSchema.safeParse(raw);
        if (!parsed.success) return null;
        // '@'가 있으면 이메일, 없으면 아이디로 찾는다
        const { login, code, codeId } = parsed.data;
        const user = await db.user.findUnique({ where: login.includes("@") ? { email: login } : { username: login } });
        // 로그인 화면과 /api/auth 어느 쪽으로 와도 여기를 지난다
        const by = { ip: clientIp(request.headers), realMail: sendsRealMail() };
        const device = await readKnownDevice((await cookies()).get(KNOWN_DEVICE_COOKIE)?.value);
        const deviceId = knownDeviceId(device, user);
        const account = user?.id ?? login;
        const rules = loginRules({ ...by, account, deviceId });
        const accountKey = loginAccountRule(account).key;
        let attempt = await takeAttempt(rules);
        // 계정 전체 제한에만 걸렸으면 이메일 인증번호를 확인한 뒤에만 비밀번호를 본다. IP 제한은 그대로 센다
        const byCode = attempt.limited !== null && attempt.ruleKey === accountKey;
        if (byCode && code) attempt = await takeAttempt([...rules.filter((r) => r.key !== accountKey), loginCodeAccountRule(account)]);
        if (attempt.limited !== null) throw new LoginLimitedError(attempt.limited, byCode && !code);
        if (byCode && !(await checkLoginCode(codeId, user?.email ?? null, code))) throw new LoginLimitedError(WRONG_CODE_MESSAGE, true);
        const codeAttempt = byCode ? await takeAttempt(loginByCodeRules(account)) : null;
        if (codeAttempt && codeAttempt.limited !== null) throw new LoginLimitedError(codeAttempt.limited);
        // 계정이 있든 없든 같은 일을 한다
        const ok = await bcrypt.compare(parsed.data.password, user?.passwordHash ?? DUMMY_HASH);
        if (!user || !ok) return null;
        if (byCode && !(await consumeLoginCode(user.email, code))) throw new LoginLimitedError(WRONG_CODE_MESSAGE, true);
        attempt.refund();
        codeAttempt?.refund();
        await rememberDevice(user);
        return { id: user.id, email: user.email, name: user.name, sessionVersion: user.sessionVersion };
      },
    }),
  ],
});

export const { handlers, auth, signIn } = nextAuth;

/** 이 브라우저를 그 계정으로 로그인한 적 있는 기기로 적는다. 비밀번호를 확인한 뒤에만 부른다 (src/lib/known-device.ts) */
export async function rememberDevice(user: { id: string; sessionVersion: number }) {
  const jar = await cookies();
  const device = await readKnownDevice(jar.get(KNOWN_DEVICE_COOKIE)?.value);
  jar.set(KNOWN_DEVICE_COOKIE, await knownDeviceValue(device, user), {
    path: "/",
    maxAge: KNOWN_DEVICE_MAX_AGE,
    httpOnly: true,
    sameSite: "lax",
    secure: (await headers()).get("x-forwarded-proto") === "https",
  });
}

/** 로그아웃. 늦게 온 응답이 세션 쿠키를 되살려도 무효가 되도록 로그아웃한 세션을 적어 둔다 (src/lib/signed-out.ts) */
export async function signOut({ redirectTo }: { redirectTo: string }) {
  const h = await headers();
  const id = await sessionId(new Headers(h));
  const jar = await cookies();
  jar.delete(RENEWED_SESSION_COOKIE);
  if (id) {
    jar.set(SIGNED_OUT_COOKIE, addSignedOut(jar.get(SIGNED_OUT_COOKIE)?.value, id), {
      path: "/",
      maxAge: SIGNED_OUT_MAX_AGE,
      httpOnly: true,
      sameSite: "lax",
      secure: h.get("x-forwarded-proto") === "https",
    });
  }
  await nextAuth.signOut({ redirectTo });
}

/**
 * 사용자가 직접 누른 로그아웃 · 탈퇴. userId는 방금까지 쓸 수 있던 세션의 사용자이고, 이미 끝난 세션이면 null이다.
 * 쓸 수 있던 세션일 때만 그 사용자를 브라우저에 알려 메모 임시저장을 지우게 한다 (src/lib/memo-drafts.ts의 endSession).
 */
export async function signOutByUser({ userId, redirectTo }: { userId: string | null; redirectTo: string }) {
  if (userId)
    (await cookies()).set(LOGGED_OUT_USER_COOKIE, userId, {
      path: "/",
      maxAge: 60,
      httpOnly: false, // 화면의 스크립트가 읽고 바로 지운다
      sameSite: "lax",
      secure: (await headers()).get("x-forwarded-proto") === "https",
    });
  await signOut({ redirectTo });
}

/** 이 요청의 세션이 아직 쓸 수 있으면 그 사용자 id, 이미 끝났으면 null */
export async function liveUserId() {
  const session = await auth();
  if (!session?.user?.id) return null;
  const user = await db.user.findUnique({ where: { id: session.user.id }, select: { sessionVersion: true } });
  return user && (await isLiveSession(session, user)) ? session.user.id : null;
}

/** 세션이 끝나지 않았는지. 비밀번호를 바꾸거나 모든 기기에서 로그아웃하면 그 전에 로그인한 세션은 번호가 달라 끝난 것으로 본다 */
export async function isLiveSession(session: Session, user: { sessionVersion: number }) {
  if (session.user.sessionVersion === user.sessionVersion) return true;
  // 이 요청에서 세션을 새로 발급했으면(reissueSession) 새 쿠키는 cookies()에만 있고 auth()가 읽는 headers()는 예전 그대로다
  const token = await sessionToken(new Headers({ cookie: (await cookies()).toString() }));
  return token?.uid === session.user.id && sessionVersionOf(token) === user.sessionVersion;
}

/** 다른 기기의 세션을 끝낸 뒤 이 기기는 계속 쓰도록 새 번호로 세션을 다시 발급한다 */
export async function reissueSession(sessionVersion: number) {
  const jar = await cookies();
  for (const { name, value, options } of await reissuedSessionCookies(new Headers(await headers()), sessionVersion)) jar.set(name, value, options);
}

/** 로그인한 사용자(DB에 실제로 존재)를 반환. 없으면 로그인 페이지로. 같은 화면 요청 안에서는 한 번만 조회한다. */
export const requireUser = cache(async () => {
  const session = await auth();
  const id = session?.user?.id;
  if (!session || !id) redirect("/login");
  // company를 user의 select에 넣으면 사용자를 읽은 뒤 회사를 차례로 읽는다. 모든 화면이 기다리는 조회라 나란히 보낸다
  const [found, company] = await Promise.all([
    db.user.findUnique({
      where: { id },
      select: { id: true, email: true, name: true, isCompanyAdmin: true, companyId: true, leaveEnabled: true, sessionVersion: true },
    }),
    db.company.findFirst({ where: { members: { some: { id } } }, select: { leaveEnabled: true } }),
  ]);
  // 세션 쿠키는 있는데 사용자가 없거나 끝난 세션이면 /login ↔ /today 무한 리다이렉트가 생기므로 세션부터 지운다
  if (!found) redirect("/logout");
  const { sessionVersion, ...user } = found;
  if (!(await isLiveSession(session, { sessionVersion }))) redirect("/logout");
  // 연차를 쓰는지는 isLeaveEnabled(user)로 확인한다 (leaveEnabled는 개인 계정일 때만 쓰는 값)
  return { ...user, company };
});
