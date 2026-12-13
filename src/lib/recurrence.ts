import { RRule, rrulestr, type Weekday } from "rrule";

/**
 * 반복 규칙은 "앱 기준 시간대의 벽시계 시각"으로 계산해야 요일/날짜가 어긋나지 않는다.
 * rrule 라이브러리는 UTC로 계산하므로 오프셋만큼 밀어서(floating time) 계산한 뒤 되돌린다.
 * 기본값: 한국 표준시(+09:00, DST 없음)
 */
export const TZ_OFFSET_MIN = Number(process.env.NEXT_PUBLIC_TZ_OFFSET_MINUTES ?? 540);
const toFloating = (d: Date) => new Date(d.getTime() + TZ_OFFSET_MIN * 60_000);
const fromFloating = (d: Date) => new Date(d.getTime() - TZ_OFFSET_MIN * 60_000);

export type RecurringLike = {
  id: string;
  start: Date;
  end: Date;
  rrule: string | null;
  exdates: Date[];
};

export type Occurrence<T> = T & {
  /** 달력에서 쓰는 고유 키: 단일 일정은 id, 반복 회차는 id::ISO */
  key: string;
  occurrenceStart: Date;
  occurrenceEnd: Date;
  isRecurring: boolean;
};

function ruleFor(ev: RecurringLike) {
  return rrulestr(ev.rrule!, { dtstart: toFloating(ev.start) });
}

/**
 * 일정 [start, end)가 범위 [rangeStart, rangeEnd)와 겹치는지.
 * end는 배타적이므로(종일 일정은 다음날 0시) end == rangeStart면 겹치지 않는다.
 * 길이 0인 일정(start == end)은 시작 시각이 범위 안에 있으면 포함한다.
 */
function overlapsRange(start: number, end: number, rangeStart: number, rangeEnd: number) {
  return start < rangeEnd && (end > rangeStart || start >= rangeStart);
}

/** [rangeStart, rangeEnd) 와 겹치는 모든 회차를 펼친다 */
export function expandEvent<T extends RecurringLike>(ev: T, rangeStart: Date, rangeEnd: Date): Occurrence<T>[] {
  const duration = ev.end.getTime() - ev.start.getTime();
  if (!ev.rrule) {
    const overlaps = overlapsRange(ev.start.getTime(), ev.end.getTime(), rangeStart.getTime(), rangeEnd.getTime());
    return overlaps
      ? [{ ...ev, key: ev.id, occurrenceStart: ev.start, occurrenceEnd: ev.end, isRecurring: false }]
      : [];
  }
  const excluded = new Set(ev.exdates.map((d) => d.getTime()));
  const from = toFloating(new Date(rangeStart.getTime() - duration));
  const to = toFloating(rangeEnd);
  return ruleFor(ev)
    .between(from, to, true)
    .map(fromFloating)
    .filter((s) => !excluded.has(s.getTime()))
    .filter((s) => overlapsRange(s.getTime(), s.getTime() + duration, rangeStart.getTime(), rangeEnd.getTime()))
    .map((s) => ({
      ...ev,
      key: `${ev.id}::${s.toISOString()}`,
      occurrenceStart: s,
      occurrenceEnd: new Date(s.getTime() + duration),
      isRecurring: true,
    }));
}

export function expandEvents<T extends RecurringLike>(events: T[], rangeStart: Date, rangeEnd: Date) {
  return events
    .flatMap((e) => {
      // 규칙 하나가 깨져 있어도 달력 전체가 멈추지 않도록 그 일정만 건너뛴다
      try {
        return expandEvent(e, rangeStart, rangeEnd);
      } catch (err) {
        console.error(`반복 규칙을 펼치지 못했습니다 (event ${e.id})`, err);
        return [];
      }
    })
    .sort((a, b) => a.occurrenceStart.getTime() - b.occurrenceStart.getTime());
}

/** 회차 시작 시각들만 (알림 워커용) */
export function occurrenceStartsBetween(ev: RecurringLike, from: Date, to: Date): Date[] {
  if (!ev.rrule) return ev.start >= from && ev.start < to ? [ev.start] : [];
  const excluded = new Set(ev.exdates.map((d) => d.getTime()));
  return ruleFor(ev)
    .between(toFloating(from), toFloating(to), true)
    .map(fromFloating)
    .filter((s) => s >= from && s < to && !excluded.has(s.getTime()));
}

// ---------- 루틴 등록 폼 <-> RRULE ----------

export type RoutineRule =
  | { freq: "WEEKLY"; interval: number; weekdays: number[]; until?: Date | null } // 0=월 … 6=일
  | { freq: "MONTHLY"; interval: number; monthDays: number[]; until?: Date | null }
  | { freq: "DAILY"; interval: number; until?: Date | null };

const WEEKDAYS: Weekday[] = [RRule.MO, RRule.TU, RRule.WE, RRule.TH, RRule.FR, RRule.SA, RRule.SU];
export const WEEKDAY_LABELS = ["월", "화", "수", "목", "금", "토", "일"];

export function buildRrule(r: RoutineRule): string {
  const opts: ConstructorParameters<typeof RRule>[0] = {
    freq: RRule[r.freq],
    interval: Math.max(1, r.interval || 1),
  };
  if (r.freq === "WEEKLY" && r.weekdays.length) opts.byweekday = r.weekdays.map((d) => WEEKDAYS[d]);
  if (r.freq === "MONTHLY" && r.monthDays.length) opts.bymonthday = r.monthDays;
  if (r.until) opts.until = toFloating(r.until);
  return new RRule(opts).toString().replace(/^RRULE:/, "");
}

export const MAX_RRULE_INTERVAL = 366;

/**
 * 저장할 반복 규칙을 검증하고 앱이 만드는 형태(buildRrule)로 정규화한다.
 * DAILY·WEEKLY·MONTHLY만 허용하고 그 밖의 항목(BYHOUR, COUNT 등)은 버린다. 잘못되면 throw.
 */
export function normalizeRrule(rule: string): string {
  const o = RRule.parseString(rule.replace(/^RRULE:/i, ""));
  if (o.freq !== RRule.DAILY && o.freq !== RRule.WEEKLY && o.freq !== RRule.MONTHLY) throw new Error("unsupported freq");
  const interval = o.interval ?? 1;
  if (!Number.isInteger(interval) || interval < 1 || interval > MAX_RRULE_INTERVAL) throw new Error("bad interval");
  const r = parseRrule(rule.replace(/^RRULE:/i, ""));
  if (r.freq === "WEEKLY" && r.weekdays.some((d) => !Number.isInteger(d) || d < 0 || d > 6)) throw new Error("bad weekday");
  if (r.freq === "MONTHLY" && r.monthDays.some((d) => !Number.isInteger(d) || d === 0 || d < -1 || d > 31)) throw new Error("bad monthday");
  if (r.until && Number.isNaN(r.until.getTime())) throw new Error("bad until");
  return buildRrule(r);
}

export function parseRrule(rule: string): RoutineRule {
  const o = RRule.parseString(rule);
  const interval = o.interval ?? 1;
  const until = o.until ? fromFloating(o.until) : null;
  if (o.freq === RRule.WEEKLY) {
    const days = ([] as (Weekday | number)[]).concat((o.byweekday as Weekday[] | undefined) ?? []);
    return {
      freq: "WEEKLY",
      interval,
      until,
      weekdays: days.map((d) => (typeof d === "number" ? d : d.weekday)),
    };
  }
  if (o.freq === RRule.MONTHLY) {
    const md = ([] as number[]).concat((o.bymonthday as number[] | number | undefined) ?? []);
    return { freq: "MONTHLY", interval, until, monthDays: md };
  }
  return { freq: "DAILY", interval, until };
}

export function describeRrule(rule: string | null): string {
  if (!rule) return "";
  try {
    const r = parseRrule(rule);
    const every = r.interval > 1 ? `${r.interval}` : "";
    let s: string;
    if (r.freq === "WEEKLY")
      s = `매${every ? ` ${every}` : ""}주 ${r.weekdays.length ? r.weekdays.map((d) => WEEKDAY_LABELS[d]).join("·") : ""}`.trim();
    else if (r.freq === "MONTHLY")
      s = `매${every ? ` ${every}개` : ""}월 ${r.monthDays.length ? r.monthDays.map((d) => (d === -1 ? "말일" : `${d}일`)).join(", ") : ""}`.trim();
    else s = every ? `${every}일마다` : "매일";
    return s;
  } catch {
    return "반복";
  }
}
