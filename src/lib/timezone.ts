/**
 * 앱 기준 시간대의 UTC 오프셋(분). 기본값: 한국 표준시(+09:00, DST 없음)
 * 거의 모든 화면이 쓰는 값이라, rrule을 가져오는 recurrence.ts와 떼어 둔다 (첫 로딩에 rrule이 딸려 오지 않게).
 */
export const TZ_OFFSET_MIN = Number(process.env.NEXT_PUBLIC_TZ_OFFSET_MINUTES ?? 540);
