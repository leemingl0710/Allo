/**
 * 메모 화면(memo-board.tsx)이 이 브라우저(localStorage)에 두는 임시저장의 규칙.
 * - 쓸 수 있는 세션에서 로그아웃하거나 탈퇴하면 지운다.
 * - 이미 끝난 세션에서 로그아웃하면 남긴다. 같은 사용자가 3일 안에 다시 로그인하면 이어서 쓴다.
 * - 다른 사용자가 로그인하면 지운다.
 */
const PREFIX = "allo:memo-drafts:";
export const draftsKey = (userId: string) => `${PREFIX}${userId}`;

/** 임시저장과 함께 적는, 세션이 끝난 채 남겨진 때(ms). 없으면(쓰는 중이거나 예전 형식) 기한이 없다 */
const LEFT_AT = "leftAt";
const LEFT_DRAFTS_MAX_AGE = 3 * 24 * 60 * 60 * 1000;

/** 방금 로그아웃 · 탈퇴한 사용자 id. 그때까지 쓸 수 있던 세션일 때만 서버가 넣는다 (src/auth.ts의 signOutByUser) */
export const LOGGED_OUT_USER_COOKIE = "allo.logged-out-user";

/** 저장된 값. 없거나 깨졌거나 남겨 둔 기한이 지났으면 null */
export function readStoredDrafts(key: string): Record<string, unknown> | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(localStorage.getItem(key) ?? "null");
  } catch {
    return null;
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return null;
  const stored = parsed as Record<string, unknown>;
  const leftAt = stored[LEFT_AT];
  return typeof leftAt === "number" && Date.now() - leftAt >= LEFT_DRAFTS_MAX_AGE ? null : stored;
}

/** 저장소를 쓸 수 없는 브라우저에서도 화면이 죽지 않게 한다 */
function eachDrafts(fn: (key: string) => void) {
  try {
    const keys = Array.from({ length: localStorage.length }, (_, i) => localStorage.key(i));
    for (const key of keys) if (key?.startsWith(PREFIX)) fn(key);
  } catch {}
}

/** 로그인 화면에서: 남은 임시저장에 남겨진 때를 적고, 기한이 지난 것은 지운다 */
export function markLeftDrafts() {
  eachDrafts((key) => {
    const stored = readStoredDrafts(key);
    if (!stored) localStorage.removeItem(key);
    else if (typeof stored[LEFT_AT] !== "number") localStorage.setItem(key, JSON.stringify({ ...stored, [LEFT_AT]: Date.now() }));
  });
}

/** 로그인한 화면에서: 다른 사용자의 임시저장과 기한이 지난 것을 지우고, 이 사용자의 것은 기한을 없애 이어서 쓴다 */
export function claimDrafts(userId: string) {
  eachDrafts((key) => {
    const stored = key === draftsKey(userId) ? readStoredDrafts(key) : null;
    if (!stored) localStorage.removeItem(key);
    else if (LEFT_AT in stored) {
      delete stored[LEFT_AT];
      localStorage.setItem(key, JSON.stringify(stored));
    }
  });
}

/** 서버가 알려 준 방금 로그아웃한 사용자 id를 읽고 지운다 */
function takeLoggedOutUser() {
  const id = document.cookie.match(new RegExp(`(?:^|; )${LOGGED_OUT_USER_COOKIE.replace(".", "\\.")}=([^;]+)`))?.[1];
  if (id) document.cookie = `${LOGGED_OUT_USER_COOKIE}=; path=/; max-age=0`;
  return id && decodeURIComponent(id);
}

/**
 * 로그아웃 · 탈퇴 액션을 실행하고, 쓸 수 있는 세션을 끝냈으면 그 사용자의 메모 임시저장을 지운다.
 * 이미 끝난 세션이었거나 실패하면(비밀번호 틀림, 연결 끊김 등) 서버가 사용자를 알려 주지 않으므로 그대로 둔다.
 * 이동 방식에 따라 액션의 결과가 비거나 예외로 오므로, 결과가 아니라 쿠키로 확인한다.
 */
export async function endSession<T>(action: () => Promise<T>) {
  takeLoggedOutUser(); // 앞선 로그아웃이 남긴 값은 쓰지 않는다
  try {
    return await action();
  } finally {
    const userId = takeLoggedOutUser();
    try {
      if (userId) localStorage.removeItem(draftsKey(userId));
    } catch {}
  }
}
