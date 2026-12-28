import { describe, expect, it } from "vitest";
import { dayOffChecker, previewLeaveUnits, type LeaveLedger } from "@/lib/leave-preview";

const ledger = (patch: Partial<LeaveLedger> = {}): LeaveLedger => ({
  today: "2027-01-04",
  grants: [{ grantedOn: "2027-01-01", expiresOn: "2028-01-01", days: 15 }],
  usages: [],
  closed: [],
  ...patch,
});

describe("달력 연차 미리보기", () => {
  it("종일 · 반차를 한 번에 계산한다", () => {
    const p = previewLeaveUnits(ledger(), "2027-01-13", "2027-01-13");
    expect(p.FULL).toEqual({ ok: true, days: 1, remaining: 15, after: 14 });
    expect(p.AM_HALF).toEqual({ ok: true, days: 0.5, remaining: 15, after: 14.5 });
    expect(p.PM_HALF).toEqual({ ok: true, days: 0.5, remaining: 15, after: 14.5 });
  });

  it("여러 날을 고르면 반차는 안 된다", () => {
    const p = previewLeaveUnits(ledger(), "2027-01-13", "2027-01-15");
    expect(p.FULL).toMatchObject({ ok: true, days: 3, after: 12 });
    expect(p.AM_HALF.ok).toBe(false);
  });

  it("공휴일과 회사 휴무일을 빼고, 기존 사용분을 잔여에서 뺀다", () => {
    const p = previewLeaveUnits(
      ledger({
        closed: [{ start: "2027-01-14", end: "2027-01-14" }],
        usages: [{ startDate: "2027-01-20", endDate: "2027-01-21", unit: "FULL", status: "USED", days: 2 }],
      }),
      // 회사 휴무일 1/14를 낀 1/13(수)~1/15(금)
      "2027-01-13",
      "2027-01-15",
    );
    expect(p.FULL).toMatchObject({ ok: true, days: 2, remaining: 13, after: 11 });
  });

  it("이미 등록한 날과 겹치면 거절한다", () => {
    const p = previewLeaveUnits(
      ledger({ usages: [{ startDate: "2027-01-13", endDate: "2027-01-13", unit: "AM_HALF", status: "USED", days: 0.5 }] }),
      "2027-01-13",
      "2027-01-13",
    );
    expect(p.FULL.ok).toBe(false);
    expect(p.AM_HALF.ok).toBe(false);
    // 오전 반차를 쓴 날에 오후 반차는 된다
    expect(p.PM_HALF).toMatchObject({ ok: true, days: 0.5 });
  });

  it("쉬는 날: 공휴일 · 대체공휴일 · 여러 날 회사 휴무일", () => {
    const off = dayOffChecker([{ start: "2027-03-02", end: "2027-03-04" }], "2027-02-01", "2027-03-31");
    expect(["2027-02-08", "2027-02-09", "2027-03-01", "2027-03-02", "2027-03-04"].every(off)).toBe(true);
    expect(off("2027-03-05")).toBe(false);
  });
});
