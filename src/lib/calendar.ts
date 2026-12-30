/** 달력 화면과 GET /api/calendar가 함께 쓰는 순수 함수 (DB·React 의존성 없음) */
import { appToday, fromDateOnly, toDateOnly } from "./dates";
import { getHolidaysBetween } from "./holidays";

const DAY_MS = 86_400_000;
export const nextDay = (d: string) => toDateOnly(new Date(fromDateOnly(d).getTime() + DAY_MS));

/** 달력 범위를 앱 시간대 날짜 [start, end)로. 범위의 끝은 배타적인 0시이므로 1ms 앞 날짜까지가 범위 */
export const calendarDates = (start: Date, end: Date) => ({
  start: appToday(start),
  end: nextDay(appToday(new Date(end.getTime() - 1))),
});

/** 달력에 표시하는 쉬는 날·행사일. HOLIDAY=법정 공휴일, CLOSED·EVENT=회사 공유일. 날짜는 [start, end) "YYYY-MM-DD" */
export type CalendarHoliday = {
  key: string;
  kind: "HOLIDAY" | "CLOSED" | "EVENT";
  title: string;
  start: string;
  end: string;
  description: string;
};

/** 달력 범위의 법정 공휴일·대체공휴일. 계산만 하므로 서버에 묻지 않는다 */
export function statutoryHolidays(start: Date, end: Date): CalendarHoliday[] {
  const range = calendarDates(start, end);
  return getHolidaysBetween(range.start, range.end).map((h) => ({
    key: `holiday:${h.date}:${h.name}`,
    kind: "HOLIDAY",
    title: h.name,
    start: h.date,
    end: nextDay(h.date),
    description: "",
  }));
}

export type CalendarQuery = {
  start: Date;
  end: Date;
  scope: "all" | "personal" | "project";
  projectIds: string[];
  statuses: string[];
  routines: boolean;
};

/** GET /api/calendar 주소의 조건. 같은 조건이면 같은 문자열이 나온다 (calendar-view가 받아 둔 응답을 다시 쓸 때의 열쇠) */
export function calendarSearchParams(q: CalendarQuery) {
  const p = new URLSearchParams({ start: q.start.toISOString(), end: q.end.toISOString(), scope: q.scope });
  if (q.scope === "project") for (const id of [...q.projectIds].sort()) p.append("project", id);
  for (const s of [...q.statuses].sort()) p.append("status", s);
  if (!q.routines) p.set("routines", "0");
  return p.toString();
}
