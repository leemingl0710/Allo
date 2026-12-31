import { RRule, type Weekday } from "rrule";
import { TZ_OFFSET_MIN } from "./timezone";

export { TZ_OFFSET_MIN };

/**
 * 반복 규칙은 "앱 기준 시간대의 벽시계 시각"으로 계산해야 요일/날짜가 어긋나지 않는다.
 * rrule 라이브러리는 UTC로 계산하므로 오프셋만큼 밀어서(floating time) 계산한 뒤 되돌린다.
 */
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

/** 반복 일정 한 회차의 최대 길이(일). 반복 주기가 이보다 길면 주기까지 허용한다 (석 달마다 석 달짜리 일정) */
export const MAX_RECURRING_DAYS = 31;
/** 이 규칙에서 한 회차의 최대 길이(일). 저장할 때 막고, 그 전에 저장된 더 긴 일정은 펼칠 때 여기까지로 줄인다 */
export const maxOccurrenceDays = (rrule: string) => maxDaysOf(parseRrule(rrule));
function maxDaysOf(r: RoutineRule) {
  return Math.max(MAX_RECURRING_DAYS, r.interval * { DAILY: 1, WEEKLY: 7, MONTHLY: 31 }[r.freq]);
}

type RuleOptions = ReturnType<typeof RRule.parseString>;

/**
 * ruleStarts가 정확히 계산할 수 있는 규칙인지: INTERVAL·UNTIL과 매주의 BYDAY, 매월의 BYMONTHDAY만 있는 DAILY·WEEKLY·MONTHLY.
 * 저장할 때 이 형태로 정규화하지만, 그 전에 저장된 규칙에는 FREQ=YEARLY나 COUNT 등이 있을 수 있다.
 */
function isSupportedRule(o: RuleOptions) {
  if (o.freq !== RRule.DAILY && o.freq !== RRule.WEEKLY && o.freq !== RRule.MONTHLY) return false;
  return Object.keys(o).every(
    (k) =>
      k === "freq" || k === "interval" || k === "until" ||
      (k === "byweekday" && o.freq === RRule.WEEKLY) ||
      (k === "bymonthday" && o.freq === RRule.MONTHLY),
  );
}

/** 지원하지 않는 규칙의 [from, to] 안 회차 시작 시각들. 시작일부터 세므로 느리지만 규칙을 그대로 따른다 */
function libraryStarts(ev: RecurringLike, o: RuleOptions, from: Date, to: Date): Date[] {
  return new RRule({ ...o, dtstart: toFloating(ev.start) }, true).between(toFloating(from), toFloating(to), true).map(fromFloating);
}

const DAY = 86_400_000;
const mod = (n: number, m: number) => ((n % m) + m) % m;
const sorted = (days: number[]) => [...new Set(days)].sort((a, b) => a - b);

/**
 * [from, to] 안의 회차 시작 시각들 (양 끝 포함, 이른 것부터).
 * 시작일부터 하나씩 세지 않고 조회 범위 근처의 주기로 바로 건너뛰므로, 시작일이 아무리 오래전이어도 범위 길이만큼만 계산한다.
 * isSupportedRule인 규칙만 받는다. 결과는 rrule 라이브러리와 같다 (tests/recurrence.test.ts).
 */
function ruleStarts(ev: RecurringLike, r: RoutineRule, from: Date, to: Date): Date[] {
  const interval = Math.max(1, r.interval);
  const base = toFloating(ev.start).getTime();
  const lo = Math.max(base, toFloating(from).getTime());
  const hi = Math.min(toFloating(to).getTime(), r.until ? toFloating(r.until).getTime() : Infinity);
  const out: Date[] = [];
  const add = (t: number) => {
    if (t >= lo && t <= hi) out.push(fromFloating(new Date(t)));
  };
  const baseDay = Math.floor(base / DAY);
  const time = base - baseDay * DAY;

  if (r.freq === "DAILY") {
    const step = interval * DAY;
    for (let t = base + Math.ceil((lo - base) / step) * step; t <= hi; t += step) add(t);
  } else if (r.freq === "WEEKLY") {
    const weekday = mod(baseDay + 3, 7); // 0=월. 1970-01-01은 목요일
    const weekdays = r.weekdays.length ? sorted(r.weekdays) : [weekday];
    const step = interval * 7 * DAY;
    const monday = (baseDay - weekday) * DAY;
    for (let week = monday + Math.floor((lo - monday) / step) * step; week <= hi; week += step)
      for (const d of weekdays) add(week + d * DAY + time);
  } else {
    const monthOf = (t: number) => new Date(t).getUTCFullYear() * 12 + new Date(t).getUTCMonth();
    // Date.UTC는 0~99년을 1900년대로 읽으므로 연도를 따로 넣는다
    const monthStart = (m: number) => new Date(0).setUTCFullYear(Math.floor(m / 12), mod(m, 12), 1);
    const monthDays = r.monthDays.length ? r.monthDays : [new Date(base).getUTCDate()];
    const first = monthOf(base);
    for (let m = first + Math.floor((monthOf(lo) - first) / interval) * interval; monthStart(m) <= hi; m += interval) {
      const start = monthStart(m);
      const length = Math.round((monthStart(m + 1) - start) / DAY);
      const days = monthDays.map((d) => (d < 0 ? length + d + 1 : d)).filter((d) => d >= 1 && d <= length);
      for (const d of sorted(days)) add(start + (d - 1) * DAY + time);
    }
  }
  return out;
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
  if (!ev.rrule) {
    const overlaps = overlapsRange(ev.start.getTime(), ev.end.getTime(), rangeStart.getTime(), rangeEnd.getTime());
    return overlaps
      ? [{ ...ev, key: ev.id, occurrenceStart: ev.start, occurrenceEnd: ev.end, isRecurring: false }]
      : [];
  }
  const excluded = new Set(ev.exdates.map((d) => d.getTime()));
  const options = RRule.parseString(ev.rrule);
  const rule = isSupportedRule(options) ? toRoutineRule(options) : null;
  const length = ev.end.getTime() - ev.start.getTime();
  // 최대 길이는 지원하는 규칙의 주기로 정한 것이라, 그 밖의 규칙(매년 두 달짜리 일정 등)은 줄이지 않는다
  const duration = rule ? Math.min(length, maxDaysOf(rule) * DAY) : length;
  const from = new Date(rangeStart.getTime() - duration);
  return (rule ? ruleStarts(ev, rule, from, rangeEnd) : libraryStarts(ev, options, from, rangeEnd))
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
  const options = RRule.parseString(ev.rrule);
  const starts = isSupportedRule(options) ? ruleStarts(ev, toRoutineRule(options), from, to) : libraryStarts(ev, options, from, to);
  return starts.filter((s) => s < to && !excluded.has(s.getTime()));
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

/** 두 반복 규칙의 뜻이 같은지. 항목이나 요일·날짜의 순서, 생략한 INTERVAL=1 같은 표기 차이는 무시한다 */
export function sameRrule(a: string | null, b: string | null): boolean {
  if (a === b) return true;
  if (!a || !b) return false;
  const canonical = (rule: string) => {
    const r = parseRrule(normalizeRrule(rule));
    if (r.freq === "WEEKLY") return buildRrule({ ...r, weekdays: sorted(r.weekdays) });
    if (r.freq === "MONTHLY") return buildRrule({ ...r, monthDays: sorted(r.monthDays) });
    return buildRrule(r);
  };
  try {
    return canonical(a) === canonical(b);
  } catch {
    return false; // 읽을 수 없는 옛 규칙은 바뀐 것으로 본다
  }
}

/** 등록 폼에 채울 규칙. 폼이 다루지 못하는 FREQ는 DAILY로 보고 그 밖의 항목은 버리므로, 회차를 펼칠 때는 isSupportedRule을 먼저 확인한다 */
export const parseRrule = (rule: string): RoutineRule => toRoutineRule(RRule.parseString(rule));

function toRoutineRule(o: RuleOptions): RoutineRule {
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
