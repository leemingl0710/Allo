/**
 * 연차 등록 미리보기 (순수 함수, 날짜는 앱 시간대 기준 "YYYY-MM-DD")
 *
 * 달력은 지급 · 사용 내역과 회사 휴무일(LeaveLedger)을 한 번 받아 두고, 날짜를 고를 때마다 서버에 묻지 않고 바로 계산한다.
 * 서버도 같은 계산으로 등록 여부를 다시 확인하므로, 받아 둔 내역이 낡았어도 잘못 등록되지는 않는다.
 */
import { getHolidaysBetween } from "@/lib/holidays";
import { planLeaveUsage, summarizeLeave, type ExistingLeave, type GrantLike, type LeaveUnit } from "@/lib/leave";

export type LeaveLedger = {
  /** 서버가 계산한 오늘 (앱 시간대) */
  today: string;
  grants: GrantLike[];
  /** 사용 중(USED)인 연차 */
  usages: (ExistingLeave & { days: number })[];
  /** 회사 휴무일(CLOSED) 기간. 개인 계정이면 비어 있다 */
  closed: { start: string; end: string }[];
};

export type LeavePreview =
  | { ok: true; days: number; remaining: number; after: number }
  | { ok: false; days: number; remaining: number; error: string };

export const LEAVE_UNITS: LeaveUnit[] = ["FULL", "AM_HALF", "PM_HALF"];

const nextDay = (d: string) => new Date(Date.parse(`${d}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10);

/** [start, end] 범위의 쉬는 날: 법정 공휴일 · 대체공휴일 + 회사 휴무일 */
export function dayOffChecker(closed: LeaveLedger["closed"], start: string, end: string) {
  const off = new Set(getHolidaysBetween(start, nextDay(end)).map((h) => h.date));
  for (const c of closed) {
    if (c.end < start || c.start > end) continue;
    for (let d = c.start; d <= c.end; d = nextDay(d)) off.add(d);
  }
  return (d: string) => off.has(d);
}

/** 고른 기간을 종일 · 오전 반차 · 오후 반차로 등록했을 때의 차감 일수와 잔여 */
export function previewLeaveUnits(ledger: LeaveLedger, startDate: string, endDate: string): Record<LeaveUnit, LeavePreview> {
  const { today, grants, usages } = ledger;
  const summary = summarizeLeave(grants, usages, today);
  const isDayOff = dayOffChecker(ledger.closed, startDate, endDate);
  const existing = usages.filter((u) => u.endDate >= startDate && u.startDate <= endDate);
  const remaining = summary.remaining;
  const out = {} as Record<LeaveUnit, LeavePreview>;
  for (const unit of LEAVE_UNITS) {
    const r = planLeaveUsage({ startDate, endDate, unit }, { balance: summary, existing, isDayOff, today, ledger: { grants, usages } });
    out[unit] = r.ok ? { ok: true, days: r.days, remaining, after: r.after } : { ok: false, days: r.days, remaining, error: r.error };
  }
  return out;
}
