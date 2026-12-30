/** 완료된 일정·할 일은 최근 것부터 이만큼씩 보여 준다 */
export const DONE_STEP = 30;

/** 주소의 done(보여 줄 완료 항목 수)을 읽는다. 없거나 이상한 값이면 기본 개수 */
export function parseDoneLimit(v: unknown) {
  const n = typeof v === "string" && /^\d{1,6}$/.test(v) ? Number(v) : 0;
  return Math.max(n, DONE_STEP);
}
