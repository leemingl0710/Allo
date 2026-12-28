import { describe, expect, it } from "vitest";
import {
  addMonths,
  annualDays,
  computeLeaveGrants,
  DEFAULT_LEAVE_POLICY as LAW,
  nextLeaveGrant,
  planGrantSync,
  serviceYears,
  summarizeLeave,
  type LeavePolicyInput,
} from "@/lib/leave";

const fiscal: LeavePolicyInput = { ...LAW, basis: "FISCAL_YEAR", fiscalYearStartMonth: 1 };

describe("날짜 계산", () => {
  it("월말 보정", () => {
    expect(addMonths("2026-01-31", 1)).toBe("2026-02-28");
    expect(addMonths("2024-01-31", 1)).toBe("2024-02-29");
    expect(addMonths("2026-11-15", 3)).toBe("2027-02-15");
    // 0~99년도 1900년대로 바뀌지 않는다
    expect(addMonths("0026-03-01", 12)).toBe("0027-03-01");
  });
  it("만 근속 연수", () => {
    expect(serviceYears("2020-03-01", "2026-02-28")).toBe(5);
    expect(serviceYears("2020-03-01", "2026-03-01")).toBe(6);
    expect(serviceYears("2026-03-01", "2026-02-01")).toBe(0);
  });
});

describe("근속 연수별 연차 일수 (근로기준법 기본값)", () => {
  it.each([
    [1, 15],
    [2, 15],
    [3, 16],
    [4, 16],
    [5, 17],
    [10, 19],
    [21, 25],
    [30, 25],
  ])("근속 %i년 → %i일", (years, days) => expect(annualDays(LAW, years)).toBe(days));

  it("가산 주기 0이면 가산 없음, 최대 일수로 제한", () => {
    expect(annualDays({ ...LAW, incrementEveryYears: 0 }, 20)).toBe(15);
    expect(annualDays({ ...LAW, baseDays: 20, incrementEveryYears: 1, incrementDays: 2, maxDays: 24 }, 5)).toBe(24);
  });
});

describe("입사일 기준 지급", () => {
  it("1년 미만은 매월 1일 (최대 11일), 1년이 되면 소멸", () => {
    const grants = computeLeaveGrants(LAW, "2026-03-10", "2027-03-09");
    expect(grants).toHaveLength(11);
    expect(grants.every((g) => g.kind === "MONTHLY" && g.days === 1 && g.expiresOn === "2027-03-10")).toBe(true);
    expect(grants[0].grantedOn).toBe("2026-04-10");
    expect(grants[10].grantedOn).toBe("2027-02-10");
  });

  it("입사 n주년마다 연차, 다음 주년에 소멸", () => {
    const annual = computeLeaveGrants(LAW, "2020-03-10", "2026-12-27").filter((g) => g.kind === "ANNUAL");
    expect(annual.map((g) => [g.grantedOn, g.days, g.expiresOn])).toEqual([
      ["2021-03-10", 15, "2022-03-10"],
      ["2022-03-10", 15, "2023-03-10"],
      ["2023-03-10", 16, "2024-03-10"],
      ["2024-03-10", 16, "2025-03-10"],
      ["2025-03-10", 17, "2026-03-10"],
      ["2026-03-10", 17, "2027-03-10"],
    ]);
  });

  it("월차를 끄면 1년 미만은 지급 없음", () => {
    expect(computeLeaveGrants({ ...LAW, firstYearMonthly: false }, "2026-03-10", "2027-03-09")).toEqual([]);
  });

  it("입사 전에는 아무것도 없다", () => {
    expect(computeLeaveGrants(LAW, "2027-01-02", "2026-12-27")).toEqual([]);
  });
});

describe("회계연도 기준 지급", () => {
  it("첫 회계연도에는 전년도 근무 비율만큼(0.5일 단위 올림)", () => {
    // 2025-07-01 입사 → 2026-01-01에 184/365 × 15 = 7.56 → 8일
    const grants = computeLeaveGrants({ ...fiscal, firstYearMonthly: false }, "2025-07-01", "2028-01-01");
    expect(grants.map((g) => [g.kind, g.grantedOn, g.days, g.expiresOn])).toEqual([
      ["PRORATED", "2026-01-01", 8, "2027-01-01"],
      ["ANNUAL", "2027-01-01", 15, "2028-01-01"],
      ["ANNUAL", "2028-01-01", 15, "2029-01-01"],
    ]);
  });

  it("회계연도 시작일에 입사하면 다음 해 전체 지급", () => {
    const grants = computeLeaveGrants({ ...fiscal, firstYearMonthly: false }, "2025-01-01", "2026-01-01");
    expect(grants.map((g) => [g.kind, g.grantedOn, g.days])).toEqual([["ANNUAL", "2026-01-01", 15]]);
  });

  it("회계연도 시작 월을 바꿀 수 있다 (4월)", () => {
    const grants = computeLeaveGrants({ ...fiscal, fiscalYearStartMonth: 4, firstYearMonthly: false }, "2025-10-01", "2026-04-01");
    // 2025-04-01 ~ 2026-04-01 (365일) 중 182일 근무 → 7.48 → 7.5일
    expect(grants.map((g) => [g.kind, g.grantedOn, g.days, g.expiresOn])).toEqual([["PRORATED", "2026-04-01", 7.5, "2027-04-01"]]);
  });

  it("월차와 비례 연차가 함께 지급된다", () => {
    const grants = computeLeaveGrants(fiscal, "2026-07-01", "2027-01-01");
    expect(grants.filter((g) => g.kind === "MONTHLY")).toHaveLength(6);
    expect(grants.find((g) => g.kind === "PRORATED")?.days).toBe(8); // 184/365 × 15 = 7.56 → 8
  });
});

describe("다음 지급 · 현황", () => {
  it("다음 지급", () => {
    expect(nextLeaveGrant(LAW, "2020-03-10", "2026-12-27")).toMatchObject({ kind: "ANNUAL", grantedOn: "2027-03-10", days: 18 });
    expect(nextLeaveGrant(LAW, "2026-12-01", "2026-12-27")).toMatchObject({ kind: "MONTHLY", grantedOn: "2027-01-01", days: 1 });
  });

  it("오늘 유효한 지급분 합계와 취소하지 않은 사용분만 센다", () => {
    const grants = [
      { grantedOn: "2025-03-10", expiresOn: "2026-03-10", days: 17 }, // 소멸
      { grantedOn: "2026-03-10", expiresOn: "2027-03-10", days: 17 },
    ];
    const usages = [
      { startDate: "2026-01-05", days: 3, status: "USED" as const }, // 지난 연차에서 사용
      { startDate: "2026-05-04", days: 1, status: "USED" as const },
      { startDate: "2026-08-14", days: 0.5, status: "USED" as const },
      { startDate: "2026-09-01", days: 2, status: "CANCELED" as const },
    ];
    expect(summarizeLeave(grants, usages, "2026-12-27")).toMatchObject({ granted: 17, used: 1.5, remaining: 15.5, expiresOn: "2027-03-10" });
  });

  it("유효한 지급분이 없으면 0", () => {
    expect(summarizeLeave([], [], "2026-12-27")).toMatchObject({ granted: 0, used: 0, remaining: 0, expiresOn: null });
  });
});

describe("지급 내역 맞추기 (planGrantSync)", () => {
  const hire = "2024-03-10";
  const today = "2026-12-27";
  const stored = (policy: LeavePolicyInput) =>
    computeLeaveGrants(policy, hire, today).map((g, i) => ({ id: `g${i}`, autoKey: `${g.kind}:${g.grantedOn}`, ...g }));

  it("이미 맞으면 할 일이 없다", () => {
    const plan = planGrantSync(stored(LAW), computeLeaveGrants(LAW, hire, today), today);
    expect(plan).toEqual({ deletes: [], updates: [], creates: [] });
  });

  it("기준이 바뀌면 유효한 지급분만 고치고 소멸한 것은 그대로", () => {
    const richer = { ...LAW, baseDays: 20, maxDays: 30 };
    const plan = planGrantSync(stored(LAW), computeLeaveGrants(richer, hire, today), today);
    // 2026-03-10 지급분(근속 2년)만 유효
    expect(plan.updates.map((u) => [u.grant.grantedOn, u.grant.days])).toEqual([["2026-03-10", 20]]);
    expect(plan.deletes).toEqual([]);
    expect(plan.creates).toEqual([]);
  });

  it("입사일 기준 → 회계연도 기준: 유효한 지급분을 바꾸고 지난 해는 새로 만들지 않는다", () => {
    const plan = planGrantSync(stored(LAW), computeLeaveGrants(fiscal, hire, today), today);
    const s = stored(LAW);
    expect(plan.deletes).toEqual([s.find((g) => g.grantedOn === "2026-03-10")!.id]);
    // 회계연도 기준 2026-01-01 지급분만 새로 (2025-01-01 비례 연차는 이미 소멸한 해라 만들지 않음)
    expect(plan.creates.map((g) => [g.kind, g.grantedOn])).toEqual([["ANNUAL", "2026-01-01"]]);
  });

  it("새 기념일이 지나면 그 지급분을 만든다", () => {
    const before = stored(LAW).filter((g) => g.grantedOn < "2026-03-10");
    const plan = planGrantSync(before, computeLeaveGrants(LAW, hire, today), today);
    expect(plan.creates.map((g) => g.grantedOn)).toEqual(["2026-03-10"]);
  });

  it("오랫동안 안 열어 소멸한 지급분도 마지막 기록 이후면 채운다", () => {
    const old = stored(LAW).filter((g) => g.grantedOn < "2025-03-10");
    const plan = planGrantSync(old, computeLeaveGrants(LAW, hire, today), today);
    expect(plan.creates.map((g) => g.grantedOn)).toEqual(["2025-03-10", "2026-03-10"]);
  });

  it("rebuild(입사일 변경)는 소멸한 것까지 다시 만든다", () => {
    const plan = planGrantSync(stored(LAW), computeLeaveGrants(LAW, "2024-05-01", today), today, true);
    expect(plan.deletes).toHaveLength(stored(LAW).length);
    expect(plan.creates).toHaveLength(computeLeaveGrants(LAW, "2024-05-01", today).length);
  });

  it("입사일을 지우면 모두 지운다", () => {
    expect(planGrantSync(stored(LAW), [], today, true).deletes).toHaveLength(stored(LAW).length);
  });
});
