import { TZ_OFFSET_MIN } from "./recurrence";

const OFF = TZ_OFFSET_MIN * 60_000;
const DAY = 86_400_000;

/** 앱 기준 시간대(기본 KST)의 그날 0시 */
export function startOfAppDay(d = new Date()) {
  return new Date(Math.floor((d.getTime() + OFF) / DAY) * DAY - OFF);
}
export function addDays(d: Date, n: number) {
  return new Date(d.getTime() + n * DAY);
}

const fmt = (opts: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat("ko-KR", { timeZone: "Asia/Seoul", ...opts });
const dateF = fmt({ month: "short", day: "numeric", weekday: "short" });
const timeF = fmt({ hour: "2-digit", minute: "2-digit", hour12: false });
const fullF = fmt({ year: "numeric", month: "short", day: "numeric", weekday: "short" });

export const formatDate = (d: Date | string) => dateF.format(new Date(d));
export const formatTime = (d: Date | string) => timeF.format(new Date(d));
export const formatFullDate = (d: Date | string) => fullF.format(new Date(d));
export const formatDateTime = (d: Date | string) => `${formatDate(d)} ${formatTime(d)}`;

/** <input type="datetime-local"> 값 (앱 시간대 기준) */
export function toLocalInput(d: Date | string, dateOnly = false) {
  const iso = new Date(new Date(d).getTime() + OFF).toISOString();
  return dateOnly ? iso.slice(0, 10) : iso.slice(0, 16);
}
/** datetime-local / date 입력값 -> Date (앱 시간대 기준) */
export function fromLocalInput(v: string) {
  const s = v.length === 10 ? `${v}T00:00` : v;
  return new Date(new Date(`${s}:00Z`).getTime() - OFF);
}

/** D-day 표기 */
export function dday(d: Date | string, now = new Date()) {
  const diff = Math.round((startOfAppDay(new Date(d)).getTime() - startOfAppDay(now).getTime()) / DAY);
  if (diff === 0) return "D-Day";
  return diff > 0 ? `D-${diff}` : `D+${-diff}`;
}

/** 종일 일정의 end는 다음날 0시(배타)로 저장되므로, 화면에 보일 마감 시각은 1ms 전 */
export function displayEnd(e: { end: Date | string; allDay: boolean }) {
  const d = new Date(e.end);
  return e.allDay ? new Date(d.getTime() - 1) : d;
}

/** 일정 기간 표기: 종일이면 날짜만, 여러 날이면 범위 */
export function formatRange(e: { start: Date | string; end: Date | string; allDay: boolean }) {
  const s = new Date(e.start);
  const en = displayEnd(e);
  const sameDay = startOfAppDay(s).getTime() === startOfAppDay(en).getTime();
  if (e.allDay) return sameDay ? `${formatDate(s)} 종일` : `${formatDate(s)} ~ ${formatDate(en)}`;
  return sameDay ? `${formatDate(s)} ${formatTime(s)}–${formatTime(en)}` : `${formatDateTime(s)} ~ ${formatDateTime(en)}`;
}

/** @db.Date 컬럼 값 <-> "YYYY-MM-DD" (DATE는 UTC 0시로 오간다) */
export const toDateOnly = (d: Date) => d.toISOString().slice(0, 10);
export const fromDateOnly = (s: string) => new Date(`${s}T00:00:00Z`);
/** 앱 시간대 기준 오늘 "YYYY-MM-DD" */
export const appToday = (now = new Date()) => toLocalInput(now, true);
/** "YYYY-MM-DD" 표기 (예: 2027년 3월 1일 (월)) */
export const formatDateOnly = (s: string) => formatFullDate(`${s}T00:00:00+09:00`);
