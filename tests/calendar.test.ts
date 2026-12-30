import { describe, expect, test } from "vitest";
import { calendarDates, calendarSearchParams, nextDay, statutoryHolidays } from "../src/lib/calendar";

const kst = (d: string) => new Date(`${d}T00:00:00+09:00`);
const query = { start: kst("2026-12-27"), end: kst("2027-02-07"), scope: "all" as const, projectIds: [], statuses: [], routines: true };

describe("calendarDates", () => {
  test("배타적인 끝(0시)의 날짜는 범위에 넣지 않고, 끝도 배타적으로 돌려준다", () => {
    expect(calendarDates(kst("2026-12-27"), kst("2027-02-07"))).toEqual({ start: "2026-12-27", end: "2027-02-07" });
  });
  test("끝이 0시가 아니면 그날까지 들어간다", () => {
    expect(calendarDates(kst("2026-12-27"), new Date("2027-02-07T03:00:00Z")).end).toBe("2027-02-08");
  });
  test("nextDay는 달과 해를 넘긴다", () => {
    expect(nextDay("2026-12-31")).toBe("2027-01-01");
    expect(nextDay("2028-02-28")).toBe("2028-02-29");
  });
});

describe("statutoryHolidays", () => {
  test("해를 걸친 범위의 공휴일을 종일 일정처럼 [start, end)로 만든다", () => {
    const list = statutoryHolidays(query.start, query.end);
    expect(list.find((h) => h.title === "신정")).toEqual({
      key: "holiday:2027-01-01:신정", kind: "HOLIDAY", title: "신정", start: "2027-01-01", end: "2027-01-02", description: "",
    });
  });
  test("범위 끝(배타)에 있는 공휴일은 빠진다", () => {
    expect(statutoryHolidays(kst("2026-12-27"), kst("2027-01-01"))).toEqual([]);
  });
});

describe("calendarSearchParams", () => {
  test("고른 순서가 달라도 같은 조건이면 같은 문자열", () => {
    const a = calendarSearchParams({ ...query, scope: "project", projectIds: ["b", "a"], statuses: ["QA", "DONE"] });
    const b = calendarSearchParams({ ...query, scope: "project", projectIds: ["a", "b"], statuses: ["DONE", "QA"] });
    expect(a).toBe(b);
  });
  test("프로젝트 범위가 아니면 골라 둔 프로젝트를 보내지 않는다", () => {
    expect(calendarSearchParams({ ...query, projectIds: ["a"] })).toBe(calendarSearchParams(query));
  });
  test("반복 일정을 끄면 조건이 달라진다", () => {
    expect(new URLSearchParams(calendarSearchParams({ ...query, routines: false })).get("routines")).toBe("0");
    expect(new URLSearchParams(calendarSearchParams(query)).has("routines")).toBe(false);
  });
});
