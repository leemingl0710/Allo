/**
 * 연차 지급 규칙 (순수 함수, 날짜는 앱 시간대 기준 "YYYY-MM-DD")
 *
 * - 입사 1년 미만: 입사일로부터 한 달이 될 때마다 1일씩, 최대 11일 (firstYearMonthly).
 *   출근율은 따로 기록하지 않으므로 개근했다고 보고 지급한다. 입사 1년이 되는 날 소멸.
 * - 입사일 기준(HIRE_DATE): 입사 n주년마다 annualDays(n)일 지급, 다음 주년에 소멸.
 * - 회계연도 기준(FISCAL_YEAR): 매 회계연도 시작일에 지급, 다음 회계연도 시작일에 소멸.
 *   입사 후 첫 회계연도 시작일에 근속이 1년이 안 되면 전년도 근무 일수 비율만큼(0.5일 단위 올림) 지급.
 * - annualDays(n) = 기본 일수 + floor((n-1) / 가산 주기) × 가산 일수, 최대 일수까지.
 *   기본값(15일, 2년마다 1일, 최대 25일)은 근로기준법 제60조와 같다.
 */

export type LeaveBasis = "HIRE_DATE" | "FISCAL_YEAR";
export type LeaveGrantKind = "MONTHLY" | "ANNUAL" | "PRORATED";

export type LeavePolicyInput = {
  basis: LeaveBasis;
  /** 회계연도 시작 월 (1~12) */
  fiscalYearStartMonth: number;
  baseDays: number;
  /** 몇 년마다 가산하는지. 0이면 가산 없음 */
  incrementEveryYears: number;
  incrementDays: number;
  maxDays: number;
  firstYearMonthly: boolean;
};

export const DEFAULT_LEAVE_POLICY: LeavePolicyInput = {
  basis: "HIRE_DATE",
  fiscalYearStartMonth: 1,
  baseDays: 15,
  incrementEveryYears: 2,
  incrementDays: 1,
  maxDays: 25,
  firstYearMonthly: true,
};

export type ComputedGrant = {
  kind: LeaveGrantKind;
  /** 지급일 */
  grantedOn: string;
  /** 소멸일 (이날 0시부터 쓸 수 없음) */
  expiresOn: string;
  days: number;
  note: string;
};

export const LEAVE_KIND_LABEL: Record<LeaveGrantKind, string> = {
  MONTHLY: "월차(1년 미만)",
  ANNUAL: "연차",
  PRORATED: "비례 연차",
};

const DAY = 86_400_000;
const toTime = (d: string) => Date.parse(`${d}T00:00:00Z`);
/** Date.UTC는 0~99년을 1900년대로 바꾸므로 연도를 따로 넣는다 */
const utcDate = (y: number, m: number, d: number) => {
  const t = new Date(0);
  t.setUTCFullYear(y, m - 1, d);
  return t;
};
const fromParts = (y: number, m: number, d: number) => utcDate(y, m, d).toISOString().slice(0, 10);

/** n개월 뒤 (말일 보정: 1/31 + 1개월 = 2/28) */
export function addMonths(date: string, n: number) {
  const [y, m, d] = date.split("-").map(Number);
  const total = y * 12 + (m - 1) + n;
  const ty = Math.floor(total / 12);
  const tm = (total % 12) + 1;
  const last = utcDate(ty, tm + 1, 0).getUTCDate();
  return fromParts(ty, tm, Math.min(d, last));
}
export const addYears = (date: string, n: number) => addMonths(date, n * 12);

/** 만 근속 연수 */
export function serviceYears(hireDate: string, on: string) {
  let n = Math.max(0, Number(on.slice(0, 4)) - Number(hireDate.slice(0, 4)) - 1);
  while (addYears(hireDate, n + 1) <= on) n++;
  return n;
}

/** 근속 n년(n ≥ 1)에 지급할 연차 일수 */
export function annualDays(policy: LeavePolicyInput, years: number) {
  if (years < 1) return 0;
  const steps = policy.incrementEveryYears > 0 ? Math.floor((years - 1) / policy.incrementEveryYears) : 0;
  return Math.min(policy.maxDays, policy.baseDays + steps * policy.incrementDays);
}

const roundUpHalf = (v: number) => Math.ceil(v * 2 - 1e-9) / 2;

/** 입사일부터 until(포함)까지 지급되는 연차 목록 (지급일 순) */
export function computeLeaveGrants(policy: LeavePolicyInput, hireDate: string, until: string): ComputedGrant[] {
  const out: ComputedGrant[] = [];
  const firstYearEnd = addYears(hireDate, 1);

  if (policy.firstYearMonthly) {
    for (let k = 1; k <= 11; k++) {
      const on = addMonths(hireDate, k);
      if (on > until) break;
      out.push({ kind: "MONTHLY", grantedOn: on, expiresOn: firstYearEnd, days: 1, note: `입사 ${k}개월` });
    }
  }

  if (policy.basis === "HIRE_DATE") {
    for (let n = 1; ; n++) {
      const on = addYears(hireDate, n);
      if (on > until) break;
      out.push({ kind: "ANNUAL", grantedOn: on, expiresOn: addYears(hireDate, n + 1), days: annualDays(policy, n), note: `근속 ${n}년` });
    }
  } else {
    const month = policy.fiscalYearStartMonth;
    // 입사일 다음에 오는 첫 회계연도 시작일
    let year = Number(hireDate.slice(0, 4));
    let start = fromParts(year, month, 1);
    if (start <= hireDate) start = fromParts(++year, month, 1);
    while (start <= until) {
      const next = fromParts(year + 1, month, 1);
      const years = serviceYears(hireDate, start);
      if (years >= 1) {
        out.push({ kind: "ANNUAL", grantedOn: start, expiresOn: next, days: annualDays(policy, years), note: `${year}회계연도 · 근속 ${years}년` });
      } else {
        const prev = fromParts(year - 1, month, 1);
        const ratio = (toTime(start) - toTime(hireDate)) / (toTime(start) - toTime(prev));
        const days = roundUpHalf(policy.baseDays * ratio);
        const worked = Math.round((toTime(start) - toTime(hireDate)) / DAY);
        if (days > 0) out.push({ kind: "PRORATED", grantedOn: start, expiresOn: next, days, note: `${year}회계연도 · 전년도 ${worked}일 근무 비례` });
      }
      start = next;
      year++;
    }
  }

  return out.sort((a, b) => a.grantedOn.localeCompare(b.grantedOn) || a.kind.localeCompare(b.kind));
}

/** 오늘 이후 처음 지급될 연차 (대시보드 안내용) */
export function nextLeaveGrant(policy: LeavePolicyInput, hireDate: string, today: string) {
  // 다음 지급은 늦어도 1년 남짓 안에 있다
  return computeLeaveGrants(policy, hireDate, addYears(today, 2)).find((g) => g.grantedOn > today) ?? null;
}

/** 연차 사용 내역: 본인이 바로 등록(USED), 취소하면 CANCELED로 남는다 */
export type LeaveUsageStatus = "USED" | "CANCELED";
/** endDate가 없으면 하루짜리로 본다 */
export type LeaveUsageLike = { startDate: string; endDate?: string; days: number; status: LeaveUsageStatus };
export type GrantLike = { grantedOn: string; expiresOn: string; days: number };

/**
 * 사용 내역을 지급분에 나눠 담는다. 사용분은 기간 전체에 유효한(지급일 ≤ 시작일, 종료일 < 소멸일) 지급분에서만 쓸 수 있고,
 * 날짜 순으로 가장 먼저 소멸하는 지급분부터 쓴다. 담지 못한 일수는 shortfalls로 돌려준다.
 */
export function allocateLeave(grants: GrantLike[], usages: LeaveUsageLike[]) {
  const left = grants.map((g) => g.days);
  const order = grants
    .map((_, i) => i)
    .sort((a, b) => grants[a].expiresOn.localeCompare(grants[b].expiresOn) || grants[a].grantedOn.localeCompare(grants[b].grantedOn));
  const used = usages
    .filter((u) => u.status === "USED")
    .sort((a, b) => a.startDate.localeCompare(b.startDate) || (a.endDate ?? a.startDate).localeCompare(b.endDate ?? b.startDate));
  const shortfalls: { usage: LeaveUsageLike; days: number }[] = [];
  for (const u of used) {
    const end = u.endDate ?? u.startDate;
    let need = u.days;
    for (const i of order) {
      if (need <= 1e-9) break;
      const g = grants[i];
      if (g.grantedOn > u.startDate || end >= g.expiresOn || left[i] <= 1e-9) continue;
      const take = Math.min(left[i], need);
      left[i] -= take;
      need -= take;
    }
    if (need > 1e-9) shortfalls.push({ usage: u, days: sum([need]) });
  }
  return { left: left.map((x) => sum([x])), shortfalls };
}

/**
 * 오늘 쓸 수 있는 연차 현황. grants에는 소멸한 지급분도 넣어야 지난 사용분을 제 지급분에 담을 수 있다.
 * 지급 = 오늘 유효한(지급일 ≤ 오늘 < 소멸일) 지급분 합계,
 * 사용 = 그 지급분에서 쓴 일수 (+ 유효 기간 안에 시작했는데 담지 못한 일수), 잔여 = 지급 − 사용.
 */
export function summarizeLeave(grants: GrantLike[], usages: LeaveUsageLike[], today: string) {
  const isActive = (g: GrantLike) => g.grantedOn <= today && today < g.expiresOn;
  const active = grants.filter(isActive);
  if (active.length === 0) return { granted: 0, used: 0, remaining: 0, windowStart: null, windowEnd: null, expiresOn: null, active };
  const windowStart = active.reduce((m, g) => (g.grantedOn < m ? g.grantedOn : m), active[0].grantedOn);
  const windowEnd = active.reduce((m, g) => (g.expiresOn > m ? g.expiresOn : m), active[0].expiresOn);
  const granted = sum(active.map((g) => g.days));
  const { left, shortfalls } = allocateLeave(grants, usages);
  const leftActive = sum(grants.map((g, i) => (isActive(g) ? left[i] : 0)));
  const overdrawn = sum(shortfalls.filter((x) => x.usage.startDate >= windowStart && x.usage.startDate < windowEnd).map((x) => x.days));
  const used = sum([granted, -leftActive, overdrawn]);
  // 가장 먼저 소멸하는 날 (월차와 연차가 섞여 있을 수 있음)
  const expiresOn = active.reduce((m, g) => (g.expiresOn < m ? g.expiresOn : m), active[0].expiresOn);
  return { granted, used, remaining: sum([granted, -used]), windowStart, windowEnd, expiresOn, active };
}

const sum = (xs: number[]) => Math.round(xs.reduce((a, b) => a + b, 0) * 100) / 100;

/** 정책을 한 줄로 설명 */
export function describePolicy(p: LeavePolicyInput) {
  const basis = p.basis === "HIRE_DATE" ? "입사일 기준" : `회계연도 기준(${p.fiscalYearStartMonth}월 시작)`;
  const inc = p.incrementEveryYears > 0 && p.incrementDays > 0 ? `, ${p.incrementEveryYears}년마다 ${p.incrementDays}일 가산(최대 ${p.maxDays}일)` : "";
  return `${basis} · 기본 ${p.baseDays}일${inc}${p.firstYearMonthly ? " · 1년 미만 매월 1일" : ""}`;
}

export const grantKey = (g: { kind: LeaveGrantKind; grantedOn: string }) => `${g.kind}:${g.grantedOn}`;

type StoredGrant = { id: string; autoKey: string; grantedOn: string; expiresOn: string; days: number; note: string };

/**
 * 저장된 지급 내역을 기준에 맞추는 계획. 여러 번 적용해도 결과가 같다.
 * - 아직 유효한 지급분: 기준에 맞게 고치거나, 기준에 없으면 지운다.
 * - 소멸한 지급분: 지난 기록이므로 그대로 둔다. 단 rebuild(입사일 변경)면 처음부터 다시 만든다.
 * - 빠진 지급분: 유효하거나 마지막 기록 이후의 것만 만든다 (기준을 바꿨다고 지난 해를 새로 쓰지 않음).
 */
export function planGrantSync(existing: StoredGrant[], expected: ComputedGrant[], today: string, rebuild = false) {
  const byKey = new Map(expected.map((g) => [grantKey(g), g]));
  const frozen = (e: StoredGrant) => !rebuild && e.expiresOn <= today;
  const deletes: string[] = [];
  const updates: { id: string; grant: ComputedGrant }[] = [];
  for (const e of existing) {
    if (frozen(e)) continue;
    const g = byKey.get(e.autoKey);
    if (!g) deletes.push(e.id);
    else if (e.days !== g.days || e.expiresOn !== g.expiresOn || e.note !== g.note) updates.push({ id: e.id, grant: g });
  }
  const kept = existing.filter((e) => !deletes.includes(e.id));
  const have = new Set(kept.map((e) => e.autoKey));
  const lastGranted = kept.reduce((m, e) => (e.grantedOn > m ? e.grantedOn : m), "");
  const creates = expected.filter((g) => !have.has(grantKey(g)) && (rebuild || g.expiresOn > today || g.grantedOn > lastGranted));
  return { deletes, updates, creates };
}

/* ───────────── 연차 사용 (본인 등록, 승인 없음) ───────────── */

export type LeaveUnit = "FULL" | "AM_HALF" | "PM_HALF";
export const LEAVE_UNIT_LABEL: Record<LeaveUnit, string> = { FULL: "연차", AM_HALF: "오전 반차", PM_HALF: "오후 반차" };
export const isHalf = (u: LeaveUnit) => u !== "FULL";

const shiftDay = (d: string, n: number) => new Date(toTime(d) + n * DAY).toISOString().slice(0, 10);
const isWeekend = (d: string) => {
  const wd = new Date(toTime(d)).getUTCDay();
  return wd === 0 || wd === 6;
};

/** [start, end] (둘 다 포함) 중 연차를 차감하는 날: 주말과 쉬는 날(공휴일·회사 휴무일)은 뺀다 */
export function leaveWorkdays(start: string, end: string, isDayOff: (d: string) => boolean) {
  const out: string[] = [];
  for (let d = start; d <= end; d = shiftDay(d, 1)) if (!isWeekend(d) && !isDayOff(d)) out.push(d);
  return out;
}

/** 차감 일수: 종일은 근무일마다 1일, 반차는 하루만 골랐을 때 0.5일 */
export function countLeaveDays(start: string, end: string, unit: LeaveUnit, isDayOff: (d: string) => boolean) {
  const n = leaveWorkdays(start, end, isDayOff).length;
  return isHalf(unit) ? n * 0.5 : n;
}

/**
 * 한 사람의 연차들을 다시 셀 때 각 연차의 차감 일수. rows는 등록한 순서대로 넘긴다.
 * 근무일의 오전·오후 칸을 먼저 등록한 연차부터 차지하고, 이미 다른 연차가 차지한 칸은 다시 세지 않는다.
 * (쉬는 날은 겹침 검사에서 빠지므로, 휴무일이 없어지면 두 연차가 같은 날을 덮고 있을 수 있다)
 */
export function chargedLeaveDays(rows: { id: string; startDate: string; endDate: string; unit: LeaveUnit }[], isDayOff: (d: string) => boolean) {
  const taken = new Set<string>();
  const out = new Map<string, number>();
  for (const r of rows) {
    const slots = r.unit === "FULL" ? ["AM", "PM"] : [r.unit === "AM_HALF" ? "AM" : "PM"];
    let days = 0;
    for (const d of leaveWorkdays(r.startDate, r.endDate, isDayOff))
      for (const s of slots) {
        const key = `${d}:${s}`;
        if (taken.has(key)) continue;
        taken.add(key);
        days += 0.5;
      }
    out.set(r.id, days);
  }
  return out;
}

export type LeaveRequest = { startDate: string; endDate: string; unit: LeaveUnit };
export type ExistingLeave = LeaveRequest & { status: LeaveUsageStatus };
type Balance = { remaining: number; windowStart: string | null; windowEnd: string | null };

const md = (d: string) => `${Number(d.slice(5, 7))}월 ${Number(d.slice(8, 10))}일`;

/**
 * 연차 등록 가능 여부와 차감 일수. 서버 액션과 달력 미리보기가 같은 규칙을 쓴다.
 * 막는 경우: 기간이 거꾸로 / 반차인데 여러 날 / 쉬는 날만 고름 / 이미 등록한 날과 겹침(오전·오후 반차끼리는 허용) /
 * 지금 쓸 수 있는 연차 기간 밖 / 잔여보다 많음.
 */
export function planLeaveUsage(
  req: LeaveRequest,
  ctx: {
    balance: Balance;
    existing: ExistingLeave[];
    isDayOff: (d: string) => boolean;
    today: string;
    /** 지급(소멸분 포함) · 사용 내역 전체. 주면 소멸일 전에 써야 하는 지급분을 넘겨 쓰지 않는지도 확인한다 */
    ledger?: { grants: GrantLike[]; usages: LeaveUsageLike[] };
  },
): { ok: true; days: number; after: number; workdays: string[] } | { ok: false; error: string; days: number } {
  const { startDate: start, endDate: end, unit } = req;
  if (end < start) return { ok: false, error: "종료일이 시작일보다 빠를 수 없습니다.", days: 0 };
  if (isHalf(unit) && start !== end) return { ok: false, error: "반차는 하루만 고를 수 있습니다.", days: 0 };
  // 지난 날은 취소할 수 없으므로 등록도 받지 않는다 (실수로 등록하면 되돌릴 수 없음)
  if (start < ctx.today) return { ok: false, error: "오늘 이전 날짜에는 연차를 등록할 수 없습니다.", days: 0 };
  const workdays = leaveWorkdays(start, end, ctx.isDayOff);
  const days = isHalf(unit) ? workdays.length * 0.5 : workdays.length;
  if (days === 0) return { ok: false, error: "고른 기간이 모두 주말·공휴일·회사 휴무일이라 차감할 날이 없습니다.", days };

  for (const d of workdays) {
    const clash = ctx.existing.find(
      (e) => e.status === "USED" && e.startDate <= d && d <= e.endDate && !(isHalf(e.unit) && isHalf(unit) && e.unit !== unit),
    );
    if (clash) return { ok: false, error: `${md(d)}에는 이미 ${LEAVE_UNIT_LABEL[clash.unit]}를 등록했습니다.`, days };
  }

  const { remaining, windowStart, windowEnd } = ctx.balance;
  if (!windowStart || !windowEnd) return { ok: false, error: "지금 쓸 수 있는 연차가 없습니다.", days };
  if (start < windowStart) return { ok: false, error: `${md(windowStart)} 이전 날짜는 지난 연차 기간이라 등록할 수 없습니다.`, days };
  if (end >= windowEnd) return { ok: false, error: `${md(windowEnd)}부터는 아직 지급되지 않은 연차 기간이라 등록할 수 없습니다.`, days };
  if (days > remaining) return { ok: false, error: `잔여 연차 ${remaining}일보다 많이 쓸 수 없습니다. (필요 ${days}일)`, days };
  if (ctx.ledger) {
    const shortOf = (us: LeaveUsageLike[]) => sum(allocateLeave(ctx.ledger!.grants, us).shortfalls.map((x) => x.days));
    const short = sum([shortOf([...ctx.ledger.usages, { startDate: start, endDate: end, days, status: "USED" }]), -shortOf(ctx.ledger.usages)]);
    if (short > 0)
      return { ok: false, error: `그 전에 소멸하는 연차가 있어 이 기간에는 ${Math.max(0, sum([days, -short]))}일만 쓸 수 있습니다. (필요 ${days}일)`, days };
  }
  return { ok: true, days, after: sum([remaining, -days]), workdays };
}

/** 취소할 수 있는 연차: 아직 시작하지 않았거나 오늘 시작하는 것 */
export const canCancelLeave = (u: { startDate: string; status: LeaveUsageStatus }, today: string) =>
  u.status === "USED" && u.startDate >= today;

const WD = ["일", "월", "화", "수", "목", "금", "토"];
const dateParts = (d: string) => {
  const [y, m, day] = d.split("-").map(Number);
  return { y, m, day, wd: WD[utcDate(y, m, day).getUTCDay()] };
};

/** "1월 13일(수) – 15일(금)". 달이 다르면 뒤에도 월을 붙인다 */
export function formatLeaveRange(start: string, end: string) {
  const s = dateParts(start);
  const e = dateParts(end);
  const head = `${s.m}월 ${s.day}일(${s.wd})`;
  if (start === end) return head;
  return `${head} – ${s.y !== e.y || s.m !== e.m ? `${e.m}월 ` : ""}${e.day}일(${e.wd})`;
}

/** 연차 일수 표시: 1일, 0.5일 */
export const formatDays = (n: number) => `${Number.isInteger(n) ? n : n.toFixed(1)}일`;
