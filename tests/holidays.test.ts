import { describe, expect, it } from "vitest";
import { getHolidaysBetween, getKoreanHolidays, LUNAR_YEARS } from "@/lib/holidays";

const subs = (year: number) => getKoreanHolidays(year).filter((h) => h.substitute).map((h) => h.date);
const names = (date: string) => getKoreanHolidays(Number(date.slice(0, 4))).filter((h) => h.date === date).map((h) => h.name);

describe("대한민국 공휴일", () => {
  it("양력 공휴일과 음력 명절이 모두 나온다 (2027)", () => {
    const dates = getKoreanHolidays(2027).filter((h) => !h.substitute).map((h) => `${h.date} ${h.name}`);
    expect(dates).toEqual([
      "2027-01-01 신정",
      "2027-02-06 설날 연휴",
      "2027-02-07 설날",
      "2027-02-08 설날 연휴",
      "2027-03-01 삼일절",
      "2027-05-01 노동절",
      "2027-05-05 어린이날",
      "2027-05-13 부처님오신날",
      "2027-06-06 현충일",
      "2027-07-17 제헌절",
      "2027-08-15 광복절",
      "2027-09-14 추석 연휴",
      "2027-09-15 추석",
      "2027-09-16 추석 연휴",
      "2027-10-03 개천절",
      "2027-10-09 한글날",
      "2027-12-25 기독탄신일",
    ]);
  });

  // 인사혁신처 월력요항 · 언론 보도 기준 대체공휴일
  it.each([
    [2024, ["2024-02-12", "2024-05-06"]],
    [2025, ["2025-03-03", "2025-05-06", "2025-10-08"]],
    [2026, ["2026-03-02", "2026-05-25", "2026-08-17", "2026-10-05"]],
    // 설날(일), 노동절(토), 제헌절(토), 광복절(일), 개천절(일), 한글날(토), 성탄절(토). 현충일(일)은 대체 없음
    [2027, ["2027-02-09", "2027-05-03", "2027-07-19", "2027-08-16", "2027-10-04", "2027-10-11", "2027-12-27"]],
    // 추석 당일과 개천절이 겹침
    [2028, ["2028-10-05"]],
    [2029, ["2029-05-07", "2029-05-21", "2029-09-24"]],
    [2030, ["2030-02-05", "2030-05-06"]],
  ])("%i년 대체공휴일", (year, expected) => {
    expect(subs(year)).toEqual(expected);
  });

  it("대체공휴일 이름에 원래 공휴일이 붙는다", () => {
    expect(names("2027-02-09")).toEqual(["대체공휴일(설날)"]);
    expect(names("2025-05-06")).toEqual(["대체공휴일(어린이날)"]);
  });

  it("설날·추석은 토요일과 겹쳐도 대체공휴일이 없다", () => {
    // 2026 추석 연휴 9/24(목)~9/26(토)
    expect(subs(2026)).not.toContain("2026-09-28");
  });

  it("노동절·제헌절은 2026년부터", () => {
    expect(names("2025-05-01")).toEqual([]);
    expect(names("2025-07-17")).toEqual([]);
    expect(names("2026-05-01")).toEqual(["노동절"]);
  });

  it("국경일 대체공휴일은 2021년부터", () => {
    // 2020-08-15는 토요일이지만 대체공휴일 제도 전 (2020-08-17은 임시공휴일이라 여기서는 다루지 않음)
    expect(subs(2020)).toEqual([]);
  });

  it("같은 날 두 공휴일이 겹치면 하루만 대체한다", () => {
    expect(names("2025-05-05").sort()).toEqual(["부처님오신날", "어린이날"]);
    expect(subs(2025).filter((d) => d.startsWith("2025-05"))).toEqual(["2025-05-06"]);
  });

  it("선거일·임시공휴일", () => {
    expect(names("2025-06-03")).toEqual(["대통령 선거일"]);
    expect(names("2026-06-03")).toEqual(["전국동시지방선거일"]);
  });

  it("음력 날짜표가 없는 해는 양력 공휴일만", () => {
    const year = Math.max(...LUNAR_YEARS) + 1;
    expect(getKoreanHolidays(year).some((h) => h.name.startsWith("설날"))).toBe(false);
    expect(getKoreanHolidays(year).some((h) => h.name === "신정")).toBe(true);
  });

  it("범위 조회는 [start, end) 이고 해를 넘나든다", () => {
    const list = getHolidaysBetween("2026-12-25", "2027-01-02").map((h) => h.date);
    expect(list).toEqual(["2026-12-25", "2027-01-01"]);
    expect(getHolidaysBetween("2027-01-02", "2027-02-06")).toEqual([]);
  });
});
