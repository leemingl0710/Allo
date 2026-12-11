import { describe, expect, it } from "vitest";
import { buildRrule, describeRrule, expandEvent, occurrenceStartsBetween, parseRrule } from "@/lib/recurrence";

// KST 기준 시각 생성 헬퍼
const kst = (s: string) => new Date(`${s}+09:00`);

describe("recurrence", () => {
  it("단일 일정은 범위와 겹칠 때만 반환", () => {
    const ev = { id: "a", start: kst("2026-12-10T10:00:00"), end: kst("2026-12-10T11:00:00"), rrule: null, exdates: [] };
    expect(expandEvent(ev, kst("2026-12-01T00:00:00"), kst("2027-01-01T00:00:00"))).toHaveLength(1);
    expect(expandEvent(ev, kst("2026-12-11T00:00:00"), kst("2027-01-01T00:00:00"))).toHaveLength(0);
  });

  it("주간 반복: KST 이른 아침도 요일이 어긋나지 않음", () => {
    // 2026-12-07 은 월요일. 08:00 KST = 전날 23:00 UTC
    const rule = buildRrule({ freq: "WEEKLY", interval: 1, weekdays: [0, 2] }); // 월, 수
    const ev = { id: "r", start: kst("2026-12-07T08:00:00"), end: kst("2026-12-07T09:00:00"), rrule: rule, exdates: [] };
    const occ = expandEvent(ev, kst("2026-12-07T00:00:00"), kst("2026-12-21T00:00:00"));
    expect(occ.map((o) => o.occurrenceStart.getTime())).toEqual(
      ["2026-12-07", "2026-12-09", "2026-12-14", "2026-12-16"].map((d) => kst(`${d}T08:00:00`).getTime()),
    );
    expect(occ[0].occurrenceEnd.getTime() - occ[0].occurrenceStart.getTime()).toBe(3600_000);
  });

  it("월간 반복 + 제외 회차", () => {
    const rule = buildRrule({ freq: "MONTHLY", interval: 1, monthDays: [25] });
    const ev = {
      id: "m",
      start: kst("2026-12-25T20:00:00"),
      end: kst("2026-12-25T21:00:00"),
      rrule: rule,
      exdates: [kst("2027-01-25T20:00:00")],
    };
    const occ = expandEvent(ev, kst("2026-12-01T00:00:00"), kst("2027-04-01T00:00:00"));
    expect(occ.map((o) => o.occurrenceStart.toISOString().slice(0, 10))).toEqual([
      "2026-12-25",
      "2027-02-25",
      "2027-03-25",
    ]);
  });

  it("종료일(until) 이후에는 회차가 없다", () => {
    const rule = buildRrule({ freq: "WEEKLY", interval: 1, weekdays: [4], until: kst("2026-12-31T23:59:59") });
    const ev = { id: "u", start: kst("2026-12-11T09:00:00"), end: kst("2026-12-11T10:00:00"), rrule: rule, exdates: [] };
    expect(expandEvent(ev, kst("2026-12-01T00:00:00"), kst("2027-03-01T00:00:00"))).toHaveLength(3);
  });

  it("알림용 회차 시작 시각 조회", () => {
    const rule = buildRrule({ freq: "DAILY", interval: 1 });
    const ev = { id: "d", start: kst("2026-12-01T09:00:00"), end: kst("2026-12-01T09:30:00"), rrule: rule, exdates: [] };
    expect(occurrenceStartsBetween(ev, kst("2026-12-11T08:00:00"), kst("2026-12-11T10:00:00"))).toEqual([
      kst("2026-12-11T09:00:00"),
    ]);
  });

  it("RRULE 파싱/설명", () => {
    const rule = buildRrule({ freq: "WEEKLY", interval: 2, weekdays: [0, 4] });
    expect(parseRrule(rule)).toMatchObject({ freq: "WEEKLY", interval: 2, weekdays: [0, 4] });
    expect(describeRrule(rule)).toBe("매 2주 월·금");
    expect(describeRrule(buildRrule({ freq: "MONTHLY", interval: 1, monthDays: [1, 15] }))).toBe("매월 1일, 15일");
  });
});
