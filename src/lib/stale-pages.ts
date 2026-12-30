/**
 * 달력에서 일정 · 연차를 바꾸면 달력만 다시 불러오고 다른 화면은 다시 계산하지 않는다 (액션의 refresh: false).
 * 링크로 옮기면 어차피 새로 받지만, 뒤로 가기는 전에 받아 둔 화면을 그대로 되살린다.
 * 그래서 표시해 두고, 그 뒤로는 뒤로 갈 때마다 다시 받는다 (읽는 곳: layout/header-actions.tsx).
 * 새로고침은 끝나기 전에 또 이동하면 버려지고 그것을 알 방법이 없으므로, 한 번 다시 받았다고 표시를 지우지 않는다.
 */
let stale = false;

/** 저장이 끝난 뒤 부른다. 그사이 이미 달력을 떠났으면 지금 화면을 바로 다시 받는다 (refresh: router.refresh) */
export function markPagesStale(refresh: () => void) {
  stale = true;
  if (window.location.pathname !== "/calendar") refresh();
}

export const arePagesStale = () => stale;
