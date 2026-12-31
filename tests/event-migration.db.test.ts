import { readFileSync } from "node:fs";
import { PrismaClient } from "@prisma/client";
import { rrulestr } from "rrule";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { occurrenceStartsBetween, type RecurringLike } from "@/lib/recurrence";

/**
 * 1900년 이전 일정을 옮기는 마이그레이션(20261231100000_event_date_range) 전후로 달력에 보이는 회차가 같은지 확인한다.
 * 데이터를 쓰므로 TEST_DATABASE_URL을 직접 준 때만, 로컬 DB에서만 돈다. SQL은 범위를 벗어난 일정만 고치므로 다른 테스트의 일정은 건드리지 않는다.
 *   TEST_DATABASE_URL=postgresql://allo:allo@localhost:5433/<DB> npx vitest run tests/event-migration.db.test.ts
 */
const url = process.env.TEST_DATABASE_URL;
if (url && !["localhost", "127.0.0.1"].includes(new URL(url).hostname)) throw new Error("TEST_DATABASE_URL은 로컬 DB만 쓸 수 있습니다.");

vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("@/auth", async () => {
  const { db } = await import("@/lib/db");
  return { requireUser: () => db.user.findUniqueOrThrow({ where: { id: "mig_u" } }) };
});

const OFF = 9 * 3_600_000;
const HOUR = 3_600_000;
const kst = (s: string) => new Date(`${s}+09:00`);
const [FROM, TO] = [kst("2026-12-01T00:00:00"), kst("2027-04-01T00:00:00")];

/** 마이그레이션 전의 달력이 보여 주던 회차: 그때의 앱은 rrule 라이브러리로 시작일부터 세었다 */
const shownBefore = (ev: RecurringLike) =>
  rrulestr(ev.rrule!, { dtstart: new Date(ev.start.getTime() + OFF) })
    .between(new Date(FROM.getTime() + OFF), new Date(TO.getTime() + OFF), true)
    .map((d) => new Date(d.getTime() - OFF))
    .filter((d) => d < TO && !ev.exdates.some((x) => x.getTime() === d.getTime()));
const shownAfter = (ev: RecurringLike) => occurrenceStartsBetween(ev, FROM, TO);

describe.skipIf(!url)("1900년 이전 일정 옮기기 (DB)", () => {
  let db: PrismaClient;
  let actions: typeof import("@/server/actions/events");
  const clean = () => db.user.deleteMany({ where: { id: "mig_u" } });
  const statements = readFileSync("prisma/migrations/20261231100000_event_date_range/migration.sql", "utf8").split(/;\s*$/m).filter((s) => s.trim());
  const migrate = () => db.$transaction(statements.map((s) => db.$executeRawUnsafe(s)));
  const add = (start: Date, rrule: string | null, exdates: Date[] = []) =>
    db.event.create({ data: { title: "옛 일정", start, end: new Date(start.getTime() + HOUR), rrule, exdates, ownerId: "mig_u" } });
  const get = (id: string) => db.event.findUniqueOrThrow({ where: { id } });

  beforeAll(async () => {
    db = new PrismaClient({ datasourceUrl: url });
    (globalThis as unknown as { prisma?: PrismaClient }).prisma = db;
    actions = await import("@/server/actions/events");
  });
  afterAll(async () => {
    if (!db) return;
    await clean();
    await db.$disconnect();
  });
  beforeEach(async () => {
    await clean();
    await db.user.create({ data: { id: "mig_u", email: "mig_u@test.local", name: "u", passwordHash: "x" } });
  });

  it("종료일이 있는 매월 일정은 옮긴 뒤 제목만 고쳐도 지운 회차가 되살아나지 않는다", async () => {
    const deleted = kst("2027-01-15T10:00:00");
    const old = await add(kst("0026-03-15T10:00:00"), "FREQ=MONTHLY;INTERVAL=1;UNTIL=20270320T235959Z", [deleted]);
    const before = shownBefore(old);
    expect(before).toEqual(["2026-12-15", "2027-02-15", "2027-03-15"].map((d) => kst(`${d}T10:00:00`)));

    await migrate();
    const moved = await get(old.id);
    expect(moved.start).toEqual(kst("1900-03-15T10:00:00"));
    expect(moved.rrule).toBe("FREQ=MONTHLY;INTERVAL=1;BYMONTHDAY=15;UNTIL=20270320T235959Z");
    expect(shownAfter(moved)).toEqual(before);

    const input = { title: "새 제목", start: moved.start.toISOString(), end: moved.end.toISOString(), rrule: moved.rrule };
    expect(await actions.updateEvent(old.id, input)).toMatchObject({ ok: true });
    const edited = await get(old.id);
    expect(edited).toMatchObject({ title: "새 제목", exdates: [deleted] });
    expect(shownAfter(edited)).toEqual(before);
  });

  it("규칙의 순서만 다르면 지운 회차를 지키고, 규칙이 바뀌면 비운다", async () => {
    const start = kst("2026-12-15T10:00:00");
    const deleted = kst("2027-01-15T10:00:00");
    const ev = await add(start, "FREQ=MONTHLY;INTERVAL=1;UNTIL=20270320T235959Z;BYMONTHDAY=15", [deleted]);
    const save = (rrule: string) => actions.updateEvent(ev.id, { title: "t", start: start.toISOString(), end: ev.end.toISOString(), rrule });
    expect(await save("FREQ=MONTHLY;INTERVAL=1;BYMONTHDAY=15;UNTIL=20270320T235959Z")).toMatchObject({ ok: true });
    expect((await get(ev.id)).exdates).toEqual([deleted]);
    expect(await save("FREQ=MONTHLY;INTERVAL=2;BYMONTHDAY=15;UNTIL=20270320T235959Z")).toMatchObject({ ok: true });
    expect((await get(ev.id)).exdates).toEqual([]);
  });

  it("1900년 이전에 시작한 반복 일정을 옮겨도 달력에 보이는 요일과 주가 그대로다", async () => {
    // 0~99년의 경계와 일요일(한 주 밀리지 않는 요일), 한국 시간으로만 0100년인 시작을 함께 본다
    const cases: [string, string][] = [
      ...["0026-03-11", "0026-03-15", "0099-06-10", "0099-12-31", "0100-01-01", "0100-06-10"].map((d): [string, string] => [d, "FREQ=WEEKLY;INTERVAL=2"]),
      ["0026-03-11", "FREQ=WEEKLY;INTERVAL=3;BYDAY=MO,TH,SU"],
      ["0026-03-15", "FREQ=WEEKLY;INTERVAL=3;BYDAY=MO,TH,SU"],
      ["0026-03-11", "FREQ=WEEKLY;INTERVAL=1"],
      ["1850-05-08", "FREQ=WEEKLY;INTERVAL=1"],
      ["1850-05-08", "FREQ=WEEKLY;INTERVAL=2;BYDAY=TU,FR"],
      ["0026-03-11", "FREQ=DAILY;INTERVAL=5"],
      ["0026-03-11", "FREQ=MONTHLY;INTERVAL=5"],
      ["0096-02-29", "FREQ=MONTHLY;INTERVAL=1"],
    ];
    const events = [];
    for (const [day, rrule] of cases) events.push(await add(kst(`${day}T08:00:00`), rrule));
    const before = events.map(shownBefore);

    await migrate();
    for (const [i, ev] of events.entries()) {
      const moved = await get(ev.id);
      const name = cases[i].join(" ");
      expect(before[i].length, name).toBeGreaterThan(0);
      expect(shownAfter(moved), name).toEqual(before[i]);
      expect(moved.start >= kst("1900-01-01T00:00:00"), name).toBe(true);
      expect(moved.end.getTime() - moved.start.getTime(), name).toBe(HOUR);
    }
  }, 60_000);

  it("범위 안의 일정은 그대로 둔다", async () => {
    const events = [
      await add(kst("1900-01-01T00:00:00"), "FREQ=MONTHLY;INTERVAL=1;UNTIL=20270320T235959Z"),
      await add(kst("2026-01-07T10:00:00"), "FREQ=WEEKLY;INTERVAL=2;BYDAY=WE", [kst("2027-01-06T10:00:00")]),
      await add(kst("2100-12-31T22:00:00"), null),
    ];
    await migrate();
    for (const ev of events) expect(await get(ev.id)).toEqual(ev);
  });
});
