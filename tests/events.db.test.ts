import { PrismaClient } from "@prisma/client";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * 일정 이동 · 반복 일정 수 제한 · 회차 제외가 실제 DB에 남기는 결과를 확인한다.
 * 데이터를 쓰므로 TEST_DATABASE_URL을 직접 준 때만, 로컬 DB에서만 돈다.
 *   TEST_DATABASE_URL=postgresql://allo:allo@localhost:5433/<DB> npx vitest run tests/events.db.test.ts
 */
const url = process.env.TEST_DATABASE_URL;
if (url && !["localhost", "127.0.0.1"].includes(new URL(url).hostname)) throw new Error("TEST_DATABASE_URL은 로컬 DB만 쓸 수 있습니다.");

vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("@/auth", async () => {
  const { db } = await import("@/lib/db");
  return { requireUser: () => db.user.findUniqueOrThrow({ where: { id: "evt_u" } }) };
});

const P = "evt_p";
const LIMIT = 100;

describe.skipIf(!url)("일정 저장 제한 (DB)", () => {
  let db: PrismaClient;
  let actions: typeof import("@/server/actions/events");
  const clean = () => db.user.deleteMany({ where: { id: "evt_u" } });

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
    await db.user.create({ data: { id: "evt_u", email: "evt_u@test.local", name: "u", passwordHash: "x" } });
    await db.project.create({ data: { id: P, name: P, ownerId: "evt_u", members: { create: { userId: "evt_u", role: "OWNER" } } } });
  });

  const start = new Date("2026-12-01T00:00:00Z");
  const end = new Date("2026-12-01T01:00:00Z");
  const input = (extra: object = {}) => ({ title: "t", start: start.toISOString(), end: end.toISOString(), ...extra });
  const fill = (count: number, projectId: string | null) =>
    db.event.createMany({ data: Array.from({ length: count }, () => ({ title: "r", start, end, rrule: "FREQ=DAILY;INTERVAL=1", projectId, ownerId: "evt_u" })) });

  it("범위를 벗어난 날짜로는 옮기지 않는다", async () => {
    const ev = await db.event.create({ data: { title: "t", start, end, ownerId: "evt_u" } });
    expect(await actions.moveEvent(ev.id, "1800-01-01T00:00:00Z", "1800-01-02T00:00:00Z")).toMatchObject({ ok: false, error: expect.stringContaining("1900~2100") });
    expect(await actions.moveEvent(ev.id, "2026-12-02T00:00:00Z", "2026-12-02T01:00:00Z")).toMatchObject({ ok: true });
    expect((await db.event.findUniqueOrThrow({ where: { id: ev.id } })).start).toEqual(new Date("2026-12-02T00:00:00Z"));
  });

  it("반복 일정 수를 프로젝트와 개인 일정마다 따로 제한한다", async () => {
    await fill(LIMIT - 1, P);
    // 동시에 넣어도 한 자리만 채운다
    const both = await Promise.all([1, 2].map(() => actions.createEvent(input({ rrule: "FREQ=DAILY", projectId: P }))));
    expect(both.filter((r) => r.ok)).toHaveLength(1);
    expect(await actions.createEvent(input({ projectId: P }))).toMatchObject({ ok: true }); // 반복하지 않는 일정은 세지 않는다
    const mine = await actions.createEvent(input({ rrule: "FREQ=DAILY" }));
    expect(mine).toMatchObject({ ok: true });
    // 반복 일정을 가득 찬 프로젝트로 옮기거나, 그 안의 일정을 반복으로 바꿀 수 없다
    const id = mine.ok ? mine.data!.id : "";
    expect(await actions.updateEvent(id, input({ rrule: "FREQ=DAILY", projectId: P }))).toMatchObject({ ok: false });
    // 이미 있는 반복 일정은 가득 차 있어도 고칠 수 있다
    const full = await db.event.findFirstOrThrow({ where: { projectId: P, rrule: { not: null } } });
    expect(await actions.updateEvent(full.id, input({ rrule: "FREQ=WEEKLY", projectId: P }))).toMatchObject({ ok: true });
  });

  it("실제로 있는 회차만 한 번씩 제외한다", async () => {
    const ev = await db.event.create({ data: { title: "r", start, end, rrule: "FREQ=DAILY;INTERVAL=1", ownerId: "evt_u" } });
    for (const at of ["2026-12-05T00:00:00Z", "2026-12-05T00:00:00Z", "2026-12-05T00:30:00Z"]) expect(await actions.deleteEvent(ev.id, at)).toMatchObject({ ok: true });
    expect((await db.event.findUniqueOrThrow({ where: { id: ev.id } })).exdates).toEqual([new Date("2026-12-05T00:00:00Z")]);
  });
});
