/**
 * 대한민국 법정 공휴일 + 대체공휴일 계산 (순수 함수, 날짜는 "YYYY-MM-DD")
 *
 * 근거: 「공휴일에 관한 법률」, 「관공서의 공휴일에 관한 규정」
 * - 2026년부터 노동절(5/1)·제헌절(7/17)이 공휴일이 되었고 대체공휴일도 적용된다.
 * - 음력 명절(설날·부처님오신날·추석)은 계산 대신 한국천문연구원 월력요항 기준 날짜표를 쓴다.
 *   표에 없는 해는 양력 공휴일만 나오므로, 해가 바뀌기 전에 LUNAR에 다음 해를 추가한다.
 * - 선거일·임시공휴일은 확정된 것만 EXTRA에 넣는다. 그 밖의 쉬는 날은 회사 공유일로 등록한다.
 */

export type Holiday = { date: string; name: string; substitute?: boolean };

/** 설날 당일 · 부처님오신날 · 추석 당일 (양력 MM-DD) */
const LUNAR: Record<number, { seollal: string; buddha: string; chuseok: string }> = {
  2024: { seollal: "02-10", buddha: "05-15", chuseok: "09-17" },
  2025: { seollal: "01-29", buddha: "05-05", chuseok: "10-06" },
  2026: { seollal: "02-17", buddha: "05-24", chuseok: "09-25" },
  2027: { seollal: "02-07", buddha: "05-13", chuseok: "09-15" },
  2028: { seollal: "01-27", buddha: "05-02", chuseok: "10-03" },
  2029: { seollal: "02-13", buddha: "05-20", chuseok: "09-22" },
  2030: { seollal: "02-03", buddha: "05-09", chuseok: "09-12" },
};
export const LUNAR_YEARS = Object.keys(LUNAR).map(Number);

/** 선거일 · 임시공휴일 (대체공휴일 없음) */
const EXTRA: Holiday[] = [
  { date: "2024-04-10", name: "국회의원 선거일" },
  { date: "2024-10-01", name: "임시공휴일(국군의 날)" },
  { date: "2025-01-27", name: "임시공휴일" },
  { date: "2025-06-03", name: "대통령 선거일" },
  { date: "2026-06-03", name: "전국동시지방선거일" },
  { date: "2028-04-12", name: "국회의원 선거일" },
];

/** 대체공휴일 규칙: sunday=일요일·다른 공휴일과 겹칠 때, weekend=토·일·다른 공휴일과 겹칠 때 */
type SubRule = "none" | "sunday" | "weekend";
type Base = { date: string; name: string; rule: SubRule };

const DAY = 86_400_000;
const toTime = (d: string) => Date.parse(`${d}T00:00:00Z`);
const fromTime = (t: number) => new Date(t).toISOString().slice(0, 10);
const shift = (d: string, n: number) => fromTime(toTime(d) + n * DAY);
/** 0=일 … 6=토 */
export const weekday = (d: string) => new Date(toTime(d)).getUTCDay();

function baseHolidays(year: number): Base[] {
  const y = (md: string) => `${year}-${md}`;
  // 대체공휴일 도입 시기: 설·추석·어린이날 2014, 국경일 2021, 부처님오신날·성탄절 2023, 노동절·제헌절 2026
  const from = (since: number): SubRule => (year >= since ? "weekend" : "none");
  const list: Base[] = [
    { date: y("01-01"), name: "신정", rule: "none" },
    { date: y("03-01"), name: "삼일절", rule: from(2021) },
    { date: y("05-05"), name: "어린이날", rule: from(2014) },
    { date: y("06-06"), name: "현충일", rule: "none" },
    { date: y("08-15"), name: "광복절", rule: from(2021) },
    { date: y("10-03"), name: "개천절", rule: from(2021) },
    { date: y("10-09"), name: "한글날", rule: from(2021) },
    { date: y("12-25"), name: "기독탄신일", rule: from(2023) },
  ];
  if (year >= 2026) {
    list.push({ date: y("05-01"), name: "노동절", rule: "weekend" });
    list.push({ date: y("07-17"), name: "제헌절", rule: "weekend" });
  }
  const lunar = LUNAR[year];
  if (lunar) {
    const seollal = y(lunar.seollal);
    const chuseok = y(lunar.chuseok);
    const sub: SubRule = year >= 2014 ? "sunday" : "none";
    list.push(
      { date: shift(seollal, -1), name: "설날 연휴", rule: sub },
      { date: seollal, name: "설날", rule: sub },
      { date: shift(seollal, 1), name: "설날 연휴", rule: sub },
      { date: y(lunar.buddha), name: "부처님오신날", rule: from(2023) },
      { date: shift(chuseok, -1), name: "추석 연휴", rule: sub },
      { date: chuseok, name: "추석", rule: sub },
      { date: shift(chuseok, 1), name: "추석 연휴", rule: sub },
    );
  }
  for (const h of EXTRA) if (h.date.startsWith(`${year}-`)) list.push({ ...h, rule: "none" });
  return list;
}

/** 대체공휴일 이름에 쓰는 명절 이름 (설날 연휴 → 설날) */
const familyName = (name: string) => name.replace(/ 연휴$/, "");

/** 한 해의 공휴일 목록 (날짜순, 같은 날 공휴일이 겹치면 각각 나온다) */
export function getKoreanHolidays(year: number): Holiday[] {
  const base = baseHolidays(year);
  const byDate = new Map<string, Base[]>();
  for (const h of base) byDate.set(h.date, [...(byDate.get(h.date) ?? []), h]);

  // 대체공휴일이 필요한 공휴일: 쉬는 날(토·일)과 겹치거나, 평일에 다른 공휴일과 겹쳐 하루를 잃은 경우
  const lost: Base[] = [];
  for (const [date, hs] of [...byDate].sort(([a], [b]) => a.localeCompare(b))) {
    const wd = weekday(date);
    const eligible = hs.filter((h) => (wd === 0 ? h.rule !== "none" : wd === 6 ? h.rule === "weekend" : h.rule !== "none"));
    if (wd === 0 || wd === 6) lost.push(...eligible);
    else lost.push(...eligible.slice(0, Math.max(0, hs.length - 1)));
  }

  const taken = new Set(byDate.keys());
  const subs: Holiday[] = [];
  for (const h of lost) {
    // 그날 다음의 첫 번째 비공휴일 (토·일 제외)
    let d = shift(h.date, 1);
    while (taken.has(d) || weekday(d) === 0 || weekday(d) === 6) d = shift(d, 1);
    taken.add(d);
    subs.push({ date: d, name: `대체공휴일(${familyName(h.name)})`, substitute: true });
  }

  return [...base.map(({ date, name }) => ({ date, name })), ...subs].sort(
    (a, b) => a.date.localeCompare(b.date) || a.name.localeCompare(b.name),
  );
}

/** [start, end) 범위(YYYY-MM-DD)의 공휴일 */
export function getHolidaysBetween(start: string, end: string): Holiday[] {
  const out: Holiday[] = [];
  for (let y = Number(start.slice(0, 4)); y <= Number(end.slice(0, 4)); y++)
    out.push(...getKoreanHolidays(y).filter((h) => h.date >= start && h.date < end));
  return out;
}
