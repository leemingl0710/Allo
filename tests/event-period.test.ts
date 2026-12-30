import { describe, expect, it } from "vitest";
import { eventPeriodIssue, eventSchema } from "@/lib/validators";

const kst = (s: string) => new Date(`${s}+09:00`);
const issue = (start: string, end: string, rrule: string | null = null) => eventPeriodIssue({ start: kst(start), end: kst(end), rrule });

describe("일정 기간 검증", () => {
  it("1900~2100년만 받는다 (앱 시간대 기준)", () => {
    expect(issue("1900-01-01T00:00:00", "1900-01-01T01:00:00")).toBeNull();
    expect(issue("1899-12-31T23:59:00", "1900-01-01T01:00:00")).toMatch("1900~2100");
    // 2100년 마지막 날의 종일 일정
    expect(issue("2100-12-31T00:00:00", "2101-01-01T00:00:00")).toBeNull();
    expect(issue("2100-12-31T00:00:00", "2101-01-01T00:01:00")).toMatch("1900~2100");
    expect(issue("2101-01-01T00:00:00", "2101-01-01T00:00:00")).toMatch("1900~2100");
  });

  it("일정 길이를 제한한다", () => {
    expect(issue("2020-01-01T00:00:00", "2030-01-01T00:00:00")).toBeNull();
    expect(issue("2020-01-01T00:00:00", "2031-01-01T00:00:00")).toMatch("10년");
    expect(issue("2026-01-01T00:00:00", "2026-02-01T00:00:00", "FREQ=DAILY")).toBeNull();
    expect(issue("2026-01-01T00:00:00", "2026-02-02T00:00:00", "FREQ=DAILY")).toMatch("31일");
    // 주기가 길면 겹치지 않는 만큼 허용한다
    expect(issue("2026-01-01T00:00:00", "2026-04-01T00:00:00", "FREQ=MONTHLY;INTERVAL=3")).toBeNull();
    expect(issue("2026-01-01T00:00:00", "2026-04-15T00:00:00", "FREQ=MONTHLY;INTERVAL=3")).toMatch("93일");
  });

  it("날짜가 아니거나 끝이 앞서면 거절한다", () => {
    expect(eventPeriodIssue({ start: new Date("x"), end: new Date(), rrule: null })).toBe("잘못된 시간입니다.");
    expect(issue("2026-01-02T00:00:00", "2026-01-01T00:00:00")).toBe("종료가 시작보다 빠를 수 없습니다.");
  });

  it("일정 저장에도 같은 규칙을 쓴다", () => {
    const input = { title: "t", start: kst("2026-01-01T00:00:00").toISOString(), end: kst("2026-03-01T00:00:00").toISOString() };
    expect(eventSchema.safeParse(input).success).toBe(true);
    expect(eventSchema.safeParse({ ...input, rrule: "FREQ=DAILY" }).error?.issues[0].message).toMatch("31일");
    expect(eventSchema.safeParse({ ...input, start: "0026-01-01T00:00:00Z" }).error?.issues[0].message).toMatch("1900~2100");
  });
});
