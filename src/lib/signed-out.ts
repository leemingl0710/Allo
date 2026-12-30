import { getToken } from "next-auth/jwt";

/**
 * 이 브라우저에서 마지막으로 로그아웃한 세션의 id를 담는 쿠키.
 *
 * Auth.js는 모든 요청에서 세션 쿠키를 다시 심어 연장한다. 그래서 로그아웃 전에 출발한 요청(프리페치·화면 이동 등)의
 * 응답이 로그아웃 뒤에 도착하면 지운 세션 쿠키가 되살아난다. 이미 떠난 응답은 막을 수 없으므로,
 * 로그아웃한 세션을 적어 두고 미들웨어가 되살아난 쿠키를 알아보고 지운다.
 */
export const SIGNED_OUT_COOKIE = "allo.signed-out";
/** 되살아난 세션 쿠키(기본 30일)보다 오래 남긴다 */
export const SIGNED_OUT_MAX_AGE = 31 * 24 * 60 * 60;

const SECURE_PREFIX = "__Secure-";

/** 세션 쿠키 이름인지 (HTTPS용 접두사, 길어서 나뉜 조각 포함) */
export function isSessionCookie(name: string) {
  return /^(?:__Secure-)?authjs\.session-token(?:\.\d+)?$/.test(name);
}

export const isSecureCookie = (name: string) => name.startsWith(SECURE_PREFIX);

/** 요청의 세션 id. 로그인할 때 정해져 연장해도 바뀌지 않는다. 세션이 없거나 풀 수 없으면 null */
export async function sessionId(headers: Headers) {
  const secureCookie = (headers.get("cookie") ?? "").includes(`${SECURE_PREFIX}authjs.session-token`);
  const token = await getToken({ req: { headers }, secret: process.env.AUTH_SECRET, secureCookie });
  if (!token) return null;
  // sid를 넣기 전에 로그인한 세션은 사용자 id로 구분한다 (새로 로그인하면 sid가 생겨 섞이지 않는다)
  return typeof token.sid === "string" ? token.sid : `legacy:${token.uid}`;
}
