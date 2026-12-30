/**
 * 달력에서 일정 · 연차를 바꾸면 달력만 다시 불러오고 다른 화면은 다시 계산하지 않는다 (액션의 refresh: false).
 * 링크로 옮기면 어차피 새로 받지만, 뒤로 가기는 전에 받아 둔 화면을 그대로 되살린다.
 * 그때 한 번 다시 받도록 표시해 둔다 (읽는 곳: layout/header-actions.tsx).
 */
let stale = false;

export function markPagesStale() {
  stale = true;
}

/** 표시가 있었으면 true를 돌려주고 지운다 */
export function takePagesStale() {
  const was = stale;
  stale = false;
  return was;
}
