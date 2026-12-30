/** 메모 화면(memo-board.tsx)이 쓰는 임시저장 칸 */
const draftsKey = (userId: string) => `allo:memo-drafts:${userId}`;

/** 로그인 화면으로 보내는 이동인지. 이미 끝난 세션이면 액션을 실행하지 않고 /logout으로 보내므로 구분한다 */
const toLogin = (e: unknown) => /^NEXT_REDIRECT;[^;]*;[^;]*\/login(\?|;)/.test(String((e as { digest?: unknown } | null)?.digest));

/**
 * 로그아웃 · 탈퇴 액션을 실행하고, 끝났으면 이 브라우저에 남은 그 사용자의 메모 임시저장을 지운다.
 * 이 액션들은 성공하면 결과를 돌려주지 않고 로그인 화면으로 보낸다. 실패하면(비밀번호 틀림, 연결 끊김 등) 임시저장을 그대로 둔다.
 * alwaysEnds: 실행만 되면 반드시 로그아웃하는 액션. 브라우저가 직접 이동해 결과가 비어도 성공으로 본다.
 */
export async function endSession<T>(userId: string, action: () => Promise<T>, alwaysEnds = false) {
  const clear = () => {
    try {
      localStorage.removeItem(draftsKey(userId));
    } catch {}
  };
  try {
    const res = await action();
    if (alwaysEnds && res === undefined) clear();
    return res;
  } catch (e) {
    if (toLogin(e)) clear();
    throw e;
  }
}
