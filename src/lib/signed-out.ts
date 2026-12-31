import { decode, encode, getToken, type JWT } from "next-auth/jwt";

/**
 * 이 브라우저에서 최근에 로그아웃한 세션의 id들을 담는 쿠키 (최근 것부터, 점으로 구분).
 *
 * Auth.js는 모든 요청에서 세션 쿠키를 다시 심어 연장한다. 그래서 로그아웃 전에 출발한 요청(프리페치·화면 이동 등)의
 * 응답이 로그아웃 뒤에 도착하면 지운 세션 쿠키가 되살아난다. 이미 떠난 응답은 막을 수 없으므로,
 * 로그아웃한 세션을 적어 두고 미들웨어가 되살아난 쿠키를 알아보고 지운다.
 */
export const SIGNED_OUT_COOKIE = "allo.signed-out";
/** 되살아난 세션 쿠키(기본 30일)보다 오래 남긴다 */
export const SIGNED_OUT_MAX_AGE = 31 * 24 * 60 * 60;
/** 기억할 세션 수. 여러 계정으로 잇달아 로그아웃해도 먼저 로그아웃한 세션을 알아보고, 쿠키는 200자 안팎으로 유지한다 */
export const SIGNED_OUT_LIMIT = 5;

/** 쿠키 값에 적힌 로그아웃한 세션 id들 (최근 것부터) */
export const signedOutIds = (value?: string) => (value ? value.split(".") : []);

/** 로그아웃한 세션을 맨 앞에 더한 쿠키 값. 넘치면 오래된 것부터 버린다 */
export const addSignedOut = (value: string | undefined, id: string) =>
  [id, ...signedOutIds(value).filter((x) => x !== id)].slice(0, SIGNED_OUT_LIMIT).join(".");

/**
 * 비밀번호를 바꾸며 이 기기에 새로 발급한 세션을 한 벌 더 담아 두는 쿠키 (세션 쿠키처럼 서명·암호화한 값).
 *
 * 바꾸기 전에 출발한 요청의 응답이 늦게 도착하면 예전 세션 쿠키가 새 세션 쿠키를 덮어쓴다. 이 쿠키는 비밀번호를 바꿀 때만
 * 심으므로 덮어쓰이지 않고, 미들웨어가 이것으로 새 세션을 되돌린다. 로그아웃하면 지운다.
 * 다른 기기에는 없고, 그 뒤에 또 끝낸 세션이면 되돌려도 번호가 달라 쓸 수 없다.
 */
export const RENEWED_SESSION_COOKIE = "allo.renewed-session";

const SECURE_PREFIX = "__Secure-";

/** 세션 쿠키 이름인지 (HTTPS용 접두사, 길어서 나뉜 조각 포함) */
export function isSessionCookie(name: string) {
  return /^(?:__Secure-)?authjs\.session-token(?:\.\d+)?$/.test(name);
}

export const isSecureCookie = (name: string) => name.startsWith(SECURE_PREFIX);

/** Auth.js가 쓰는 비밀값. 예전 이름(NEXTAUTH_SECRET)과, 둘 다 없을 때 쓰는 교체용 이름(AUTH_SECRET_1~3)도 받는다 */
export function authSecrets() {
  const main = process.env.AUTH_SECRET ?? process.env.NEXTAUTH_SECRET;
  if (main) return [main];
  return [process.env.AUTH_SECRET_3, process.env.AUTH_SECRET_2, process.env.AUTH_SECRET_1].filter((s) => s !== undefined && s !== "") as string[];
}

/** DB에 남기는 값(인증번호, 요청 제한 기록)을 해시할 때 섞는 비밀값. 없으면 비밀값 없이 해시하지 않고 오류를 낸다 */
export function hashSecret() {
  const [secret] = authSecrets();
  if (!secret) throw new Error("비밀값이 없습니다. AUTH_SECRET 환경 변수를 설정하세요.");
  return secret;
}

const usesSecureCookie = (headers: Headers) => (headers.get("cookie") ?? "").includes(`${SECURE_PREFIX}authjs.session-token`);

/** 요청의 세션 내용. 세션이 없거나 풀 수 없으면 null */
export async function sessionToken(headers: Headers) {
  const secret = authSecrets();
  if (secret.length === 0) return null; // getToken이 오류를 내 로그아웃까지 막히지 않게 한다
  return getToken({ req: { headers }, secret, secureCookie: usesSecureCookie(headers) });
}

/** 세션에 적힌 User.sessionVersion. 이 번호를 넣기 전에 로그인한 세션은 0(DB의 기본값)으로 본다 */
export const sessionVersionOf = (token: Record<string, unknown>) => (typeof token.sv === "number" ? token.sv : 0);

/** 세션 유지 기간(초). Auth.js의 기본값과 같다 */
const SESSION_MAX_AGE = 30 * 24 * 60 * 60;

async function encodedCookie(name: string, token: JWT, secure: boolean) {
  return {
    name,
    value: await encode({ token, secret: authSecrets(), salt: name, maxAge: SESSION_MAX_AGE }),
    options: { path: "/", httpOnly: true, sameSite: "lax" as const, secure, maxAge: SESSION_MAX_AGE },
  };
}

/** 요청이 쓰는 이름의 세션 쿠키 */
function sessionCookie(headers: Headers, token: JWT) {
  const secure = usesSecureCookie(headers);
  return encodedCookie(`${secure ? SECURE_PREFIX : ""}authjs.session-token`, token, secure);
}

/** 요청의 세션을 새 세션 id와 번호로 다시 만든 세션 쿠키와, 되돌릴 때 쓸 RENEWED_SESSION_COOKIE. 세션이 없으면 빈 배열 */
export async function reissuedSessionCookies(headers: Headers, sessionVersion: number) {
  const current = await sessionToken(headers);
  if (!current) return [];
  const token = { ...current, sid: crypto.randomUUID(), sv: sessionVersion };
  return Promise.all([sessionCookie(headers, token), encodedCookie(RENEWED_SESSION_COOKIE, token, usesSecureCookie(headers))]);
}

/** 요청의 세션이 renewed(RENEWED_SESSION_COOKIE의 값)에 담긴 같은 사용자의 세션보다 예전 것이면, 그 새 세션의 쿠키. 아니면 null */
export async function restoredSessionCookie(headers: Headers, renewed: string | undefined) {
  if (!renewed) return null;
  const current = await sessionToken(headers);
  if (!current) return null;
  try {
    const token = await decode({ token: renewed, secret: authSecrets(), salt: RENEWED_SESSION_COOKIE });
    if (!token || token.uid !== current.uid || sessionVersionOf(token) <= sessionVersionOf(current)) return null;
    return await sessionCookie(headers, token);
  } catch {
    return null; // 변조됐거나 기한이 지났거나 비밀값이 바뀌었다
  }
}

/** 요청의 세션 id. 로그인할 때 정해져 연장해도 바뀌지 않는다. 세션이 없거나 풀 수 없으면 null */
export async function sessionId(headers: Headers) {
  const token = await sessionToken(headers);
  if (!token) return null;
  // sid를 넣기 전에 로그인한 세션은 사용자 id로 구분한다 (새로 로그인하면 sid가 생겨 섞이지 않는다)
  return typeof token.sid === "string" ? token.sid : `legacy:${token.uid}`;
}
