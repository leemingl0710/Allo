import { describe, expect, it } from "vitest";
import { getHolidaysBetween } from "@/lib/holidays";
import { canCancelLeave, chargedLeaveDays, computeLeaveGrants, countLeaveDays, DEFAULT_LEAVE_POLICY, formatLeaveRange, leaveWorkdays, planLeaveUsage, summarizeLeave, type ExistingLeave, type LeaveRequest } from "@/lib/leave";

const holidays = new Set(getHolidaysBetween("2027-01-01", "2028-01-01").map((h) => h.date));
const off = (d: string) => holidays.has(d);
const none = () => false;

describe("차감 일수: 주말 · 공휴일 · 반차", () => {
  it("평일만 센다", () => {
    // 2027-01-13(수) ~ 01-15(금)
    expect(countLeaveDays("2027-01-13", "2027-01-15", "FULL", off)).toBe(3);
    // 금~월: 토·일 제외
    expect(countLeaveDays("2027-01-15", "2027-01-18", "FULL", off)).toBe(2);
  });

  it("공휴일과 대체공휴일을 뺀다", () => {
    // 설 연휴 2/6(토)~2/8(월) + 대체공휴일 2/9(화) → 2/5(금)~2/10(수) 중 근무일은 5일, 10일
    expect(leaveWorkdays("2027-02-05", "2027-02-10", off)).toEqual(["2027-02-05", "2027-02-10"]);
    // 노동절 대체공휴일 5/3(월), 어린이날 5/5(수)
    expect(countLeaveDays("2027-05-03", "2027-05-07", "FULL", off)).toBe(3);
  });

  it("회사 휴무일도 쉬는 날로 넘겨 받으면 뺀다", () => {
    const closed = (d: string) => off(d) || d === "2027-01-14";
    expect(countLeaveDays("2027-01-13", "2027-01-15", "FULL", closed)).toBe(2);
  });

  it("반차는 0.5일, 쉬는 날이면 0", () => {
    expect(countLeaveDays("2027-01-13", "2027-01-13", "AM_HALF", off)).toBe(0.5);
    expect(countLeaveDays("2027-01-16", "2027-01-16", "PM_HALF", off)).toBe(0); // 토요일
    expect(countLeaveDays("2027-03-01", "2027-03-01", "AM_HALF", off)).toBe(0); // 삼일절
  });
});

describe("연차 등록 규칙 (planLeaveUsage)", () => {
  type Balance = { remaining: number; windowStart: string | null; windowEnd: string | null };
  const balance: Balance = { remaining: 10, windowStart: "2026-11-01", windowEnd: "2027-11-01" };
  const ctx = (existing: ExistingLeave[] = [], b: Balance = balance) => ({ balance: b, existing, isDayOff: off, today: "2026-12-28" });
  const req = (startDate: string, endDate = startDate, unit: LeaveRequest["unit"] = "FULL"): LeaveRequest => ({ startDate, endDate, unit });

  it("등록 후 잔여를 계산한다", () => {
    expect(planLeaveUsage(req("2027-01-13", "2027-01-15"), ctx())).toMatchObject({ ok: true, days: 3, after: 7 });
    expect(planLeaveUsage(req("2027-01-13", "2027-01-13", "PM_HALF"), ctx())).toMatchObject({ ok: true, days: 0.5, after: 9.5 });
  });

  it("잔여보다 많으면 막는다", () => {
    const r = planLeaveUsage(req("2027-01-11", "2027-01-22"), ctx([], { ...balance, remaining: 5 }));
    expect(r).toMatchObject({ ok: false, days: 10 });
    expect(!r.ok && r.error).toContain("잔여 연차 5일보다 많이 쓸 수 없습니다");
  });

  it("반차는 하루만", () => {
    expect(planLeaveUsage(req("2027-01-13", "2027-01-14", "AM_HALF"), ctx())).toMatchObject({ ok: false, error: "반차는 하루만 고를 수 있습니다." });
  });

  it("쉬는 날만 고르면 막는다", () => {
    expect(planLeaveUsage(req("2027-02-06", "2027-02-09"), ctx())).toMatchObject({ ok: false, days: 0 });
  });

  it("이미 등록한 날과 겹치면 막고, 오전·오후 반차끼리는 허용", () => {
    const am: ExistingLeave = { ...req("2027-01-13", "2027-01-13", "AM_HALF"), status: "USED" };
    expect(planLeaveUsage(req("2027-01-13", "2027-01-13", "PM_HALF"), ctx([am]))).toMatchObject({ ok: true, days: 0.5 });
    expect(planLeaveUsage(req("2027-01-13", "2027-01-13", "AM_HALF"), ctx([am]))).toMatchObject({ ok: false, error: "1월 13일에는 이미 오전 반차를 등록했습니다." });
    expect(planLeaveUsage(req("2027-01-12", "2027-01-14"), ctx([am]))).toMatchObject({ ok: false });
    // 취소한 연차와는 겹쳐도 된다
    expect(planLeaveUsage(req("2027-01-13"), ctx([{ ...am, status: "CANCELED" }]))).toMatchObject({ ok: true });
  });

  it("지금 쓸 수 있는 연차 기간 밖이면 막는다", () => {
    expect(planLeaveUsage(req("2026-10-30"), { ...ctx(), today: "2026-10-01" })).toMatchObject({
      ok: false,
      error: "11월 1일 이전 날짜는 지난 연차 기간이라 등록할 수 없습니다.",
    });
    expect(planLeaveUsage(req("2027-11-01"), ctx())).toMatchObject({ ok: false, error: "11월 1일부터는 아직 지급되지 않은 연차 기간이라 등록할 수 없습니다." });
    expect(planLeaveUsage(req("2027-01-13"), ctx([], { remaining: 0, windowStart: null, windowEnd: null }))).toMatchObject({
      ok: false,
      error: "지금 쓸 수 있는 연차가 없습니다.",
    });
  });

  it("오늘 이전 날짜는 막는다 (지난 연차는 취소할 수 없으므로)", () => {
    expect(planLeaveUsage(req("2026-12-24"), ctx())).toMatchObject({ ok: false, error: "오늘 이전 날짜에는 연차를 등록할 수 없습니다." });
    expect(planLeaveUsage(req("2026-12-28"), ctx())).toMatchObject({ ok: true });
  });

  it("곧 소멸하는 지급분을 그 뒤 날짜에 쓰지 못하게 막는다", () => {
    // 2026-07-01 입사, 회계연도(1월) 기준 + 1년 미만 월차: 2027-03-01에는 월차 8일(2027-07-01 소멸) + 비례 8일(2028-01-01 소멸)
    const fiscal = { ...DEFAULT_LEAVE_POLICY, basis: "FISCAL_YEAR" as const };
    const grants = computeLeaveGrants(fiscal, "2026-07-01", "2027-03-01");
    const today = "2027-03-01";
    const summary = summarizeLeave(grants, [], today);
    expect(summary).toMatchObject({ granted: 16, remaining: 16, windowEnd: "2028-01-01" });
    const lateReq = req("2027-11-01", "2027-11-22"); // 평일 16일
    const r = planLeaveUsage(lateReq, { balance: summary, existing: [], isDayOff: none, today, ledger: { grants, usages: [] } });
    expect(r).toMatchObject({ ok: false, days: 16 });
    expect(!r.ok && r.error).toContain("이 기간에는 8일만 쓸 수 있습니다");
    // 월차가 남아 있는 기간이면 16일 모두 쓸 수 있다
    const early = planLeaveUsage(req("2027-03-02", "2027-03-23"), { balance: summary, existing: [], isDayOff: none, today, ledger: { grants, usages: [] } });
    expect(early).toMatchObject({ ok: true, days: 16, after: 0 });
  });

  it("월차가 소멸한 뒤에도 비례 연차 잔여를 맞게 센다", () => {
    const fiscal = { ...DEFAULT_LEAVE_POLICY, basis: "FISCAL_YEAR" as const };
    const grants = computeLeaveGrants(fiscal, "2026-07-01", "2027-08-01");
    // 3월에 월차로 5일 사용 → 7월 이후에도 비례 연차 8일은 그대로
    const usages = [{ startDate: "2027-03-02", endDate: "2027-03-08", days: 5, status: "USED" as const }];
    expect(summarizeLeave(grants, usages, "2027-03-10")).toMatchObject({ granted: 16, used: 5, remaining: 11 });
    expect(summarizeLeave(grants, usages, "2027-08-01")).toMatchObject({ granted: 8, used: 0, remaining: 8 });
  });

  it("기간이 거꾸로면 막는다", () => {
    expect(planLeaveUsage(req("2027-01-15", "2027-01-13"), { ...ctx(), isDayOff: none })).toMatchObject({ ok: false });
  });
});

describe("휴무일이 바뀐 뒤 다시 세기 (chargedLeaveDays)", () => {
  const row = (id: string, startDate: string, endDate: string, unit: LeaveRequest["unit"] = "FULL") => ({ id, startDate, endDate, unit });

  it("두 연차가 같은 날을 덮으면 먼저 등록한 연차에서만 센다", () => {
    // 2027-01-13(수)이 휴무일이라 A(12~13)와 B(13~14)가 둘 다 등록됐는데, 휴무일이 없어진 경우
    const days = chargedLeaveDays([row("A", "2027-01-12", "2027-01-13"), row("B", "2027-01-13", "2027-01-14")], none);
    expect(days.get("A")).toBe(2);
    expect(days.get("B")).toBe(1);
  });

  it("오전·오후 반차는 서로 다른 칸, 종일과 겹치면 남은 칸만", () => {
    const days = chargedLeaveDays([row("am", "2027-01-13", "2027-01-13", "AM_HALF"), row("pm", "2027-01-13", "2027-01-13", "PM_HALF"), row("full", "2027-01-13", "2027-01-14")], none);
    expect([days.get("am"), days.get("pm"), days.get("full")]).toEqual([0.5, 0.5, 1]);
  });

  it("휴무일이 생기면 그날은 빼고 센다", () => {
    expect(chargedLeaveDays([row("A", "2027-01-12", "2027-01-14")], (d) => d === "2027-01-13").get("A")).toBe(2);
  });
});

describe("취소 가능 여부", () => {
  it("오늘 이후에 시작하는 사용 중인 연차만", () => {
    expect(canCancelLeave({ startDate: "2026-12-28", status: "USED" }, "2026-12-27")).toBe(true);
    expect(canCancelLeave({ startDate: "2026-12-27", status: "USED" }, "2026-12-27")).toBe(true);
    expect(canCancelLeave({ startDate: "2026-12-26", status: "USED" }, "2026-12-27")).toBe(false);
    expect(canCancelLeave({ startDate: "2026-12-28", status: "CANCELED" }, "2026-12-27")).toBe(false);
  });
});

describe("기간 표기", () => {
  it.each([
    ["2027-01-13", "2027-01-13", "1월 13일(수)"],
    ["2027-01-13", "2027-01-15", "1월 13일(수) – 15일(금)"],
    ["2027-01-29", "2027-02-02", "1월 29일(금) – 2월 2일(화)"],
  ])("%s ~ %s", (s, e, label) => expect(formatLeaveRange(s, e)).toBe(label));
});
