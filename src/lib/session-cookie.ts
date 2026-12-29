/** 값이 있는 세션 쿠키(여러 조각으로 나뉜 것 포함)를 심는 Set-Cookie. 지우는 쿠키(빈 값)는 맞추지 않는다. */
const SETS_SESSION = /^(?:__Secure-)?authjs\.session-token(?:\.\d+)?=[^;]/;

/**
 * 미들웨어 응답에서 세션 쿠키 연장(Set-Cookie)을 남길지 정한다.
 *
 * Auth.js는 모든 요청에서 세션 쿠키를 다시 심는다. 그래서 로그아웃 전에 출발한 프리페치·RSC 요청의 응답이
 * 로그아웃 뒤에 도착하면 지운 쿠키가 되살아난다. 화면을 여는 요청(문서 이동)에서만 연장하고,
 * 뒤에서 도는 요청(프리페치·RSC·서버 액션)과 로그아웃 자체에서는 연장하지 않는다.
 */
export function keepSessionRefresh(pathname: string, accept: string | null) {
  // 브라우저는 문서 이동에만 text/html을 요청한다 (fetch는 */*, 서버 액션은 text/x-component)
  return pathname !== "/logout" && !!accept?.includes("text/html");
}

/** 세션 쿠키를 다시 심는 Set-Cookie만 뺀다. 다른 쿠키와 세션 쿠키 삭제는 그대로 둔다. */
export function dropSessionRefresh(headers: Headers) {
  const cookies = headers.getSetCookie();
  headers.delete("set-cookie");
  for (const c of cookies) if (!SETS_SESSION.test(c)) headers.append("set-cookie", c);
}
