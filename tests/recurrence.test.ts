import { describe, expect, it, vi } from "vitest";
import { RRule, rrulestr } from "rrule";
import { buildRrule, describeRrule, expandEvent, MAX_RECURRING_DAYS, occurrenceStartsBetween, parseRrule, sameRrule } from "@/lib/recurrence";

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

  it("회차 계산이 rrule 라이브러리와 같다", () => {
    const OFF = 9 * 3_600_000;
    const rules = [
      ...[1, 2, 5].map((interval) => buildRrule({ freq: "DAILY", interval })),
      buildRrule({ freq: "DAILY", interval: 3, until: kst("2027-02-10T23:59:59") }),
      ...[1, 2, 3].flatMap((interval) => [[], [0], [6, 0, 3]].map((weekdays) => buildRrule({ freq: "WEEKLY", interval, weekdays }))),
      buildRrule({ freq: "WEEKLY", interval: 2, weekdays: [1, 4], until: kst("2027-01-29T08:15:30") }),
      ...[1, 2, 7, 12].flatMap((interval) => [[], [31], [-1, 31], [29, 1, 15]].map((monthDays) => buildRrule({ freq: "MONTHLY", interval, monthDays }))),
    ];
    const starts = ["1998-02-28T00:00:00", "2023-12-31T23:30:00", "2024-02-29T08:15:30.250", "2026-12-30T00:00:00"].map(kst);
    const ranges = [
      ["2026-12-27", "2027-02-07"],
      ["2024-02-01", "2024-03-04"],
      ["2026-01-01", "2028-06-01"],
    ].map((r) => r.map((d) => kst(`${d}T00:00:00`)));
    let total = 0;
    for (const rrule of rules)
      for (const start of starts)
        for (const [from, to] of ranges) {
          const expected = rrulestr(rrule, { dtstart: new Date(start.getTime() + OFF) })
            .between(new Date(from.getTime() + OFF), new Date(to.getTime() + OFF), true)
            .map((d) => new Date(d.getTime() - OFF))
            .filter((d) => d < to);
          total += expected.length;
          expect(occurrenceStartsBetween({ id: "x", start, end: start, rrule, exdates: [] }, from, to), `${rrule} ${start.toISOString()}`).toEqual(expected);
        }
    expect(total).toBeGreaterThan(1000);
  });

  describe("지원하지 않는 규칙은 rrule 라이브러리로 펼친다", () => {
    const OFF = 9 * 3_600_000;
    const HOUR = 3_600_000;
    const [from, to] = [kst("2026-12-01T00:00:00"), kst("2027-03-01T00:00:00")];
    const library = (rrule: string, start: Date, a: Date, b: Date) =>
      rrulestr(rrule, { dtstart: new Date(start.getTime() + OFF) })
        .between(new Date(a.getTime() + OFF), new Date(b.getTime() + OFF), true)
        .map((d) => new Date(d.getTime() - OFF))
        .filter((d) => d < b);

    // [규칙, 시작, 조회 범위 안의 회차 수]
    it.each([
      ["FREQ=YEARLY", "2024-12-31T09:00:00", 1],
      ["RRULE:FREQ=YEARLY;BYMONTH=1;BYMONTHDAY=5", "2020-01-05T09:00:00", 1],
      ["FREQ=WEEKLY;COUNT=3", "2026-12-24T09:00:00", 3],
      ["FREQ=DAILY;COUNT=3", "2026-01-01T09:00:00", 0],
      ["FREQ=MONTHLY;BYDAY=1MO", "2026-01-05T09:00:00", 3],
      ["FREQ=MONTHLY;BYDAY=MO;BYSETPOS=-1", "2026-01-26T09:00:00", 3],
      ["FREQ=DAILY;BYHOUR=9", "2026-12-20T15:00:00", 70],
      ["FREQ=DAILY;BYDAY=MO,TU", "2026-12-20T09:00:00", 20],
      ["FREQ=WEEKLY;INTERVAL=2;BYDAY=SU,MO;WKST=SU", "2026-12-20T09:00:00", 11],
    ])("%s", (rrule, startText, count) => {
      const start = kst(startText);
      const ev = { id: "x", start, end: new Date(start.getTime() + HOUR), rrule, exdates: [] as Date[] };
      const expected = library(rrule, start, from, to);
      expect(expected).toHaveLength(count);
      expect(expandEvent(ev, from, to).map((o) => o.occurrenceStart)).toEqual(expected);
      expect(occurrenceStartsBetween(ev, from, to)).toEqual(expected);
      if (count) {
        const exdates = [expected[0]];
        expect(expandEvent({ ...ev, exdates }, from, to).map((o) => o.occurrenceStart)).toEqual(expected.slice(1));
        expect(occurrenceStartsBetween({ ...ev, exdates }, from, to)).toEqual(expected.slice(1));
      }
      // 알림 작업처럼 하루씩 물어도 회차가 있는 날에만 나온다
      const daily: Date[] = [];
      for (let t = from.getTime(); t < to.getTime(); t += 24 * HOUR) daily.push(...occurrenceStartsBetween(ev, new Date(t), new Date(t + 24 * HOUR)));
      expect(daily).toEqual(expected);
    });

    it("매년 두 달짜리 일정은 길이를 줄이지 않는다", () => {
      const ev = { id: "y", start: kst("2025-01-01T00:00:00"), end: kst("2025-03-01T00:00:00"), rrule: "FREQ=YEARLY", exdates: [] };
      const occ = expandEvent(ev, kst("2027-02-20T00:00:00"), kst("2027-02-21T00:00:00"));
      expect(occ.map((o) => [o.occurrenceStart, o.occurrenceEnd])).toEqual([[kst("2027-01-01T00:00:00"), kst("2027-03-01T00:00:00")]]);
    });

    it("지원하는 규칙에는 라이브러리 계산을 쓰지 않는다", () => {
      const between = vi.spyOn(RRule.prototype, "between");
      try {
        const run = (rrule: string) => {
          const ev = { id: "s", start: from, end: new Date(from.getTime() + HOUR), rrule, exdates: [] };
          expandEvent(ev, from, to);
          occurrenceStartsBetween(ev, from, to);
        };
        for (const rule of ["FREQ=DAILY;INTERVAL=2", "FREQ=WEEKLY;BYDAY=MO,FR;UNTIL=20270201T145959Z", "RRULE:FREQ=MONTHLY;INTERVAL=1;BYMONTHDAY=15,-1"]) run(rule);
        expect(between).not.toHaveBeenCalled();
        run("FREQ=YEARLY");
        expect(between).toHaveBeenCalledTimes(2);
      } finally {
        between.mockRestore();
      }
    });
  });

  it("시작일이 오래된 반복 일정도 조회 범위만큼만 계산한다", () => {
    const [from, to] = [kst("2026-12-30T00:00:00"), kst("2026-12-31T00:00:00")];
    // 회차가 하나도 없는 규칙(2월 30일)도 끝없이 찾지 않는다
    const rules: [string, number][] = [["FREQ=DAILY", 1], ["FREQ=WEEKLY;BYDAY=WE", 1], ["FREQ=MONTHLY;BYMONTHDAY=30", 1], ["FREQ=MONTHLY;INTERVAL=12;BYMONTHDAY=30", 0]];
    const t = performance.now();
    for (let i = 0; i < 100; i++)
      for (const [rrule, count] of rules) {
        const start = new Date("0001-02-01T00:00:00Z");
        expect(expandEvent({ id: "o", start, end: new Date(start.getTime() + 3_600_000), rrule, exdates: [] }, from, to)).toHaveLength(count);
      }
    expect(performance.now() - t).toBeLessThan(2000);
  });

  it("한 회차가 지나치게 긴 반복 일정은 최대 길이까지만 펼친다", () => {
    const start = kst("2020-01-01T00:00:00");
    const ev = { id: "l", start, end: kst("2026-01-01T00:00:00"), rrule: "FREQ=DAILY", exdates: [] };
    expect(expandEvent(ev, kst("2026-12-30T00:00:00"), kst("2026-12-31T00:00:00"))).toHaveLength(MAX_RECURRING_DAYS);
    // 석 달마다 석 달 동안인 일정은 줄이지 않는다
    const quarter = { id: "q", start: kst("2026-01-01T00:00:00"), end: kst("2026-04-01T00:00:00"), rrule: "FREQ=MONTHLY;INTERVAL=3", exdates: [] };
    expect(expandEvent(quarter, kst("2026-09-20T00:00:00"), kst("2026-09-21T00:00:00"))).toHaveLength(1);
  });

  it("순서나 표기만 다른 규칙은 같은 규칙으로 본다", () => {
    expect(sameRrule("FREQ=MONTHLY;INTERVAL=1;UNTIL=20270401T145959Z;BYMONTHDAY=15", "FREQ=MONTHLY;INTERVAL=1;BYMONTHDAY=15;UNTIL=20270401T145959Z")).toBe(true);
    expect(sameRrule("RRULE:FREQ=WEEKLY;BYDAY=FR,MO", "FREQ=WEEKLY;INTERVAL=1;BYDAY=MO,FR")).toBe(true);
    expect(sameRrule(null, null)).toBe(true);
    for (const other of ["FREQ=MONTHLY;INTERVAL=2;BYMONTHDAY=15", "FREQ=MONTHLY;BYMONTHDAY=16", "FREQ=MONTHLY", "FREQ=MONTHLY;BYMONTHDAY=15;UNTIL=20270401T145959Z", "FREQ=DAILY", "잘못된 규칙", null])
      expect(sameRrule("FREQ=MONTHLY;BYMONTHDAY=15", other), String(other)).toBe(false);
  });

  it("RRULE 파싱/설명", () => {
    const rule = buildRrule({ freq: "WEEKLY", interval: 2, weekdays: [0, 4] });
    expect(parseRrule(rule)).toMatchObject({ freq: "WEEKLY", interval: 2, weekdays: [0, 4] });
    expect(describeRrule(rule)).toBe("매 2주 월·금");
    expect(describeRrule(buildRrule({ freq: "MONTHLY", interval: 1, monthDays: [1, 15] }))).toBe("매월 1일, 15일");
  });
});
