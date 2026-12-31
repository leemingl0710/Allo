import { PrismaClient } from "@prisma/client";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { fromDateOnly, toDateOnly } from "@/lib/dates";
import { computeLeaveGrants, DEFAULT_LEAVE_POLICY, grantKey, type LeavePolicyInput } from "@/lib/leave";

/**
 * 회사 연차 처리(기준 저장 · 휴무일 추가/삭제)가 실제 DB에 남기는 결과를 고정한다.
 * 데이터를 쓰므로 TEST_DATABASE_URL을 직접 준 때만, 그리고 로컬 DB에서만 돈다 (.env의 DATABASE_URL은 쓰지 않는다).
 *   TEST_DATABASE_URL=postgresql://allo:allo@localhost:5433/<DB> npx vitest run tests/leave-company.db.test.ts
 */
const url = process.env.TEST_DATABASE_URL;
if (url && !["localhost", "127.0.0.1"].includes(new URL(url).hostname)) throw new Error("TEST_DATABASE_URL은 로컬 DB만 쓸 수 있습니다.");

const login = vi.hoisted(() => ({ id: "" }));
vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("@/auth", async () => {
  const { db } = await import("@/lib/db");
  return { requireUser: () => db.user.findUniqueOrThrow({ where: { id: login.id } }) };
});

const TODAY = "2026-12-29";
const CO = "ldt_co";
const OTHER = "ldt_other";
const d = fromDateOnly;

describe.skipIf(!url)("회사 연차 처리 (DB)", () => {
  let db: PrismaClient;
  let actions: typeof import("@/server/actions/company");
  let leave: typeof import("@/server/leave");

  beforeAll(async () => {
    db = new PrismaClient({ datasourceUrl: url });
    // 앱 코드(@/lib/db)도 이 연결을 쓰게 한다
    (globalThis as unknown as { prisma?: PrismaClient }).prisma = db;
    vi.useFakeTimers({ now: new Date(`${TODAY}T03:00:00Z`), toFake: ["Date"] });
    actions = await import("@/server/actions/company");
    leave = await import("@/server/leave");
  });
  const clean = async () => {
    await db.company.deleteMany({ where: { id: { in: [CO, OTHER] } } });
    await db.user.deleteMany({ where: { id: { startsWith: "ldt_" } } });
  };
  afterAll(async () => {
    vi.useRealTimers();
    if (!db) return;
    await clean();
    await db.$disconnect();
  });

  /** 입사일이 서로 다른 구성원. none은 입사일이 없고, other는 다른 회사 사람이다 */
  const MEMBERS: Record<string, string | null> = {
    admin: "2018-03-02",
    admin2: "2022-07-15",
    leap: "2024-02-29",
    second: "2025-06-10",
    first: "2026-02-28",
    newbie: "2026-08-31",
    future: "2027-02-01",
    none: null,
  };
  let seq = 0;
  const usage = (user: string, start: string, end: string, days: number, extra: object = {}) => ({
    id: `ldt_l${String(++seq).padStart(3, "0")}`,
    userId: `ldt_${user}`,
    companyId: CO,
    startDate: d(start),
    endDate: d(end),
    days,
    createdAt: new Date(Date.UTC(2026, 10, 1, 0, seq)),
    ...extra,
  });

  beforeEach(async () => {
    await clean();
    seq = 0;
    login.id = "ldt_admin";
    await db.company.createMany({ data: [CO, OTHER].map((id) => ({ id, name: id })) });
    const user = (name: string, companyId: string, hire: string | null, isCompanyAdmin = false) => ({
      id: `ldt_${name}`, email: `ldt_${name}@test.local`, name, passwordHash: "x", companyId, isCompanyAdmin, hireDate: hire ? d(hire) : null,
    });
    await db.user.createMany({ data: [...Object.entries(MEMBERS).map(([n, h]) => user(n, CO, h, n.startsWith("admin"))), user("other", OTHER, "2020-01-06", true)] });
    for (const n of [...Object.keys(MEMBERS), "other"]) await leave.syncLeaveGrants(`ldt_${n}`);
    // 입사일이 지워졌는데 남아 있는 지급분, 보관된 지급분, 이미 소멸한 지급분의 옛 일수는 기준을 바꿔도 그대로다
    await db.leaveGrant.createMany({
      data: [
        { userId: "ldt_none", companyId: CO, kind: "ANNUAL", grantedOn: d("2026-05-01"), expiresOn: d("2027-05-01"), days: 15, note: "남은 지급", autoKey: "ANNUAL:2026-05-01" },
        { userId: "ldt_second", companyId: CO, archivedAt: new Date(), kind: "ANNUAL", grantedOn: d("2026-01-01"), expiresOn: d("2027-01-01"), days: 9, note: "예전 재직", autoKey: "archived:x:ANNUAL:2026-01-01" },
      ],
    });
    await db.leaveGrant.updateMany({ where: { userId: "ldt_admin", autoKey: "ANNUAL:2020-03-02" }, data: { days: 3 } });
    await db.leaveUsage.createMany({
      data: [
        usage("admin", "2027-01-11", "2027-01-15", 5),
        usage("admin", "2026-04-06", "2026-04-08", 3),
        usage("admin2", "2027-01-12", "2027-01-12", 0.5, { unit: "AM_HALF" }),
        usage("admin2", "2027-01-12", "2027-01-12", 0.5, { unit: "PM_HALF" }),
        usage("leap", "2027-01-08", "2027-01-12", 3),
        usage("second", "2027-01-13", "2027-01-13", 1),
        usage("first", "2027-01-12", "2027-01-20", 7),
        usage("first", "2026-11-02", "2026-11-05", 4),
        usage("newbie", "2027-01-13", "2027-01-15", 3),
        usage("newbie", "2027-01-12", "2027-01-12", 1, { status: "CANCELED" }),
        usage("none", "2027-01-14", "2027-01-14", 0.5, { unit: "PM_HALF" }),
        usage("second", "2027-01-12", "2027-01-12", 1, { archivedAt: new Date() }),
        usage("other", "2027-01-12", "2027-01-12", 1, { companyId: OTHER }),
      ],
    });
  });

  /** 사람마다 지급 · 사용 내역과 잔여를 한 줄씩 */
  const dump = async () => {
    const out: Record<string, unknown> = {};
    for (const n of [...Object.keys(MEMBERS), "other"]) {
      const where = { userId: `ldt_${n}` };
      // 글자 순서는 DB 정렬 규칙(로캘)마다 다르므로 여기서 정렬한다
      const order = (g: { grantedOn: Date; autoKey: string }) => `${toDateOnly(g.grantedOn)} ${g.autoKey}`;
      const grants = (await db.leaveGrant.findMany({ where })).sort((a, b) => (order(a) < order(b) ? -1 : 1));
      const usages = await db.leaveUsage.findMany({ where, orderBy: { id: "asc" } });
      const { summary } = await leave.loadLeaveBalance(db, where.userId, n === "other" ? OTHER : CO, TODAY);
      out[n] = {
        balance: `지급 ${summary.granted} 사용 ${summary.used} 잔여 ${summary.remaining} 소멸 ${summary.expiresOn}`,
        grants: grants.map((g) => `${g.autoKey} ~${toDateOnly(g.expiresOn)} ${g.days}일 ${g.companyId} ${g.note}`),
        usages: usages.map((u) => `${u.id} ${toDateOnly(u.startDate)}~${toDateOnly(u.endDate)} ${u.unit} ${u.status} ${u.days}일`),
      };
    }
    return out;
  };
  const save = (p: Partial<LeavePolicyInput>) => actions.updateLeavePolicy({ ...DEFAULT_LEAVE_POLICY, ...p });
  const closed = (startDate: string, endDate: string) =>
    actions.createCompanyDay({ title: "휴무", kind: "CLOSED", startDate, endDate, description: "" });

  it("기준을 저장하면 구성원마다 유효한 지급분만 새 기준으로 바뀐다", async () => {
    expect(await dump()).toMatchSnapshot("처음");
    expect(await save({ baseDays: 17, incrementEveryYears: 1 })).toEqual({ ok: true, data: undefined });
    expect(await dump()).toMatchSnapshot("기본 17일 · 매년 가산");
    expect((await save({ baseDays: 17, basis: "FISCAL_YEAR", firstYearMonthly: false })).ok).toBe(true);
    expect(await dump()).toMatchSnapshot("회계연도 1월 · 월차 없음");
    expect((await save({ basis: "FISCAL_YEAR", fiscalYearStartMonth: 4 })).ok).toBe(true);
    expect(await dump()).toMatchSnapshot("회계연도 4월");
    expect((await save({})).ok).toBe(true);
    expect(await dump()).toMatchSnapshot("기본값으로 되돌림");
  });

  it("바뀐 것이 없으면 지급 내역을 다시 쓰지 않는다", async () => {
    await save({ baseDays: 16 });
    const rows = () => db.leaveGrant.findMany({ where: { companyId: CO }, orderBy: { id: "asc" } });
    const before = await rows();
    await save({ baseDays: 16 });
    expect(await rows()).toEqual(before);
  });

  it("휴무일을 추가 · 삭제하면 겹치는 연차의 차감 일수만 다시 세고, 잔여를 넘긴 사람을 알려 준다", async () => {
    const day = await closed("2027-01-12", "2027-01-14");
    expect(day.ok).toBe(true);
    expect(await dump()).toMatchSnapshot("휴무일 추가");
    // 휴무일과 겹쳐 등록한 연차는 휴무일이 없어지면 먼저 등록한 연차에서만 센다.
    // leap는 지급 내역이 밀려 있고(맞춘 뒤 세야 한다), second는 휴무일이 없어지면 잔여를 넘는다
    await db.leaveUsage.createMany({
      data: [usage("admin2", "2027-01-11", "2027-01-15", 2), usage("second", "2027-01-18", "2027-02-10", 18), usage("newbie", "2027-01-12", "2027-01-13", 0)],
    });
    await db.leaveGrant.deleteMany({ where: { userId: "ldt_leap" } });
    if (!day.ok) return;
    expect(await actions.deleteCompanyDay(day.data!.id)).toMatchSnapshot("삭제 결과");
    expect(await dump()).toMatchSnapshot("휴무일 삭제");
    expect(await actions.deleteCompanyDay(day.data!.id)).toMatchObject({ ok: false });
  });

  it("공유 행사일은 연차를 바꾸지 않는다", async () => {
    const before = await dump();
    const r = await actions.createCompanyDay({ title: "행사", kind: "EVENT", startDate: "2027-01-12", endDate: "2027-01-14", description: "" });
    expect(await dump()).toEqual(before);
    if (r.ok) expect(await actions.deleteCompanyDay(r.data!.id)).toEqual({ ok: true, data: { overdrawn: [], overdrawnUnknown: false } });
    expect(await dump()).toEqual(before);
  });

  /** 저장된 기준으로 처음부터 계산한 유효 지급분과 DB의 유효 지급분이 같은지 */
  const expectGrantsMatchPolicy = async (hires = MEMBERS) => {
    const policy = await leave.getLeavePolicy({ companyId: CO });
    for (const [n, hire] of Object.entries(hires)) {
      if (!hire) continue;
      const rows = await db.leaveGrant.findMany({ where: { userId: `ldt_${n}`, companyId: CO, archivedAt: null, expiresOn: { gt: d(TODAY) } } });
      const want = computeLeaveGrants(policy, hire, TODAY).filter((g) => g.expiresOn > TODAY);
      expect(rows.map((r) => `${r.autoKey} ${r.days}`).sort(), n).toEqual(want.map((g) => `${grantKey(g)} ${g.days}`).sort());
    }
  };

  it("두 관리자가 동시에 기준을 저장해도 지급 내역은 마지막에 저장된 기준과 같다", async () => {
    await save({});
    for (let i = 0; i < 8; i++) {
      const basis = i % 2 ? "FISCAL_YEAR" : "HIRE_DATE";
      const results = await Promise.all([save({ baseDays: 15 + (i % 3) }), save({ baseDays: 20, basis })]);
      expect(results.map((r) => r.ok)).toEqual([true, true]);
      await expectGrantsMatchPolicy();
    }
  });

  it("한 관리자의 저장이 끝나기 전에 다른 관리자가 원래 기준으로 되돌려도 지급 내역이 기준과 맞는다", async () => {
    await save({ baseDays: 15 });
    const real = db.$transaction.bind(db);
    let undo: ReturnType<typeof save> | undefined;
    const spy = vi.spyOn(db, "$transaction").mockImplementation((async (fn: (tx: unknown) => Promise<unknown>, opts: object) =>
      real(async (tx) => {
        const out = await fn(tx);
        if (!undo) {
          // 지급 내역을 썼지만 아직 확정하지 않은 때에 되돌린다
          undo = save({ baseDays: 15 });
          await new Promise((r) => setTimeout(r, 300));
        }
        return out;
      }, opts)) as never);
    try {
      expect((await save({ baseDays: 20 })).ok).toBe(true);
      expect((await undo!).ok).toBe(true);
    } finally {
      spy.mockRestore();
    }
    expect((await leave.getLeavePolicy({ companyId: CO })).baseDays).toBe(15);
    await expectGrantsMatchPolicy();
  });

  it("DB가 바빠 트랜잭션을 시작하지 못하면 나눠서 되풀이하지 않고 바로 알린다", async () => {
    await save({});
    const { Prisma } = await import("@prisma/client");
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const spy = vi.spyOn(db, "$transaction").mockRejectedValue(
      new Prisma.PrismaClientKnownRequestError("Transaction API error: Unable to start a transaction in the given time.", { code: "P2028", clientVersion: "test" }),
    );
    const result = await save({ baseDays: 23 });
    const calls = spy.mock.calls.length;
    spy.mockRestore();
    log.mockRestore();
    expect(result.ok).toBe(false);
    expect(calls).toBe(1);
  });

  it("기준 저장과 구성원의 지급 맞추기 · 입사일 변경이 겹쳐도 지급 내역이 기준과 맞는다", async () => {
    await save({});
    for (let i = 0; i < 6; i++) {
      const hire = i % 2 ? "2022-07-15" : "2021-05-03";
      const results = await Promise.allSettled([
        save({ baseDays: 15 + (i % 4), basis: i % 2 ? "FISCAL_YEAR" : "HIRE_DATE" }),
        actions.setHireDate("ldt_admin2", hire),
        ...["leap", "second", "first", "newbie"].map((n) => leave.getLeaveSummary(`ldt_${n}`, TODAY)),
      ]);
      expect(results.map((r) => r.status)).toEqual(results.map(() => "fulfilled"));
      await expectGrantsMatchPolicy({ ...MEMBERS, admin2: hire });
    }
  });

  it("묶음이 제한 시간을 넘기거나 한 명이 끝내 실패해도 나머지 구성원은 새 기준으로 맞춘다", async () => {
    await save({});
    const { Prisma } = await import("@prisma/client");
    const real = db.$transaction.bind(db);
    const error = (code: string, message = "test") => new Prisma.PrismaClientKnownRequestError(message, { code, clientVersion: "test" });
    // 1번째(전체 묶음)는 시간 초과, 그 뒤 admin2를 다루는 트랜잭션은 늘 충돌한다
    let n = 0;
    const spy = vi.spyOn(db, "$transaction").mockImplementation((async (fn: (tx: unknown) => Promise<unknown>, opts: object) => {
      if (n++ === 0) throw error("P2028", "Transaction already closed");
      return real(async (tx) => {
        const before = await tx.leaveGrant.findMany({ where: { userId: "ldt_admin2", days: 24 } });
        const out = await fn(tx);
        const after = await tx.leaveGrant.findMany({ where: { userId: "ldt_admin2", days: 24 } });
        if (after.length !== before.length) throw error("P2034");
        return out;
      }, opts);
    }) as never);
    try {
      expect(await save({ baseDays: 23 })).toMatchObject({ ok: false, error: expect.stringMatching(/동시에 처리되어/) });
    } finally {
      spy.mockRestore();
    }
    await expectGrantsMatchPolicy({ ...MEMBERS, admin2: null }); // admin2만 빼고
    expect(await db.leaveGrant.count({ where: { userId: "ldt_admin2", days: 24 } })).toBe(0);
    // 실패한 사람은 다음에 홈을 열 때 맞춰진다
    await leave.getLeaveSummary("ldt_admin2", TODAY);
    await expectGrantsMatchPolicy();
  });

  it("휴무일을 지운 뒤 잔여를 세지 못하면 삭제는 성공으로, 잔여는 확인하지 못했다고 알린다", async () => {
    const day = await closed("2027-01-12", "2027-01-14");
    if (!day.ok) throw new Error(day.error);
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const spy = vi.spyOn(db.leaveGrant, "findMany").mockRejectedValue(new Error("연결이 끊겼습니다"));
    const result = await actions.deleteCompanyDay(day.data!.id);
    spy.mockRestore();
    log.mockRestore();
    expect(await db.companyDay.count({ where: { companyId: CO } })).toBe(0);
    expect(result).toEqual({ ok: true, data: { overdrawn: [], overdrawnUnknown: true } });
  });

  describe("휴무일을 지운 뒤 밀린 지급 내역을 맞추다 실패하면 옛 내역으로 세지 않고 확인하지 못했다고 알린다", () => {
    const STALE = { userId: { in: ["ldt_leap", "ldt_admin2"] }, expiresOn: { gt: d(TODAY) } };
    /** leap와 admin2의 유효한 지급분이 옛 일수(0일)라 그대로 세면 잔여를 넘은 것으로 나오는 채로 휴무일을 지운다. 지우고 난 뒤의 트랜잭션(지급 맞추기)은 sync가 대신한다 */
    const deleteWhile = async (sync: (nth: number, run: () => Promise<unknown>) => Promise<unknown>) => {
      const day = await closed("2027-01-12", "2027-01-14");
      if (!day.ok) throw new Error(day.error);
      await db.leaveGrant.updateMany({ where: STALE, data: { days: 0 } });
      await db.leaveGrant.deleteMany({ where: { userId: "ldt_none" } }); // 맞출 사람을 위의 둘로 한정한다
      const real = db.$transaction.bind(db) as (...args: unknown[]) => Promise<unknown>;
      let n = 0;
      const log = vi.spyOn(console, "error").mockImplementation(() => {});
      const spy = vi.spyOn(db, "$transaction").mockImplementation(((...args: unknown[]) => {
        const nth = n++;
        return nth === 0 ? real(...args) : sync(nth, () => real(...args));
      }) as never);
      try {
        return await actions.deleteCompanyDay(day.data!.id);
      } finally {
        spy.mockRestore();
        log.mockRestore();
        expect(n).toBeGreaterThan(1);
        expect(await db.companyDay.count({ where: { companyId: CO } })).toBe(0);
      }
    };
    const dbError = async (code: string, message = "test") => {
      const { Prisma } = await import("@prisma/client");
      return new Prisma.PrismaClientKnownRequestError(message, { code, clientVersion: "test" });
    };
    const synced = () => db.leaveGrant.groupBy({ by: ["userId"], where: { ...STALE, days: { gt: 0 } } });
    const unknown = { ok: true, data: { overdrawn: [], overdrawnUnknown: true } };

    it("트랜잭션을 시작하지 못한 때", async () => {
      const e = await dbError("P2028", "Transaction API error: Unable to start a transaction in the given time.");
      expect(await deleteWhile(() => Promise.reject(e))).toEqual(unknown);
      expect(await synced()).toHaveLength(0);
    });

    it("나눠서 맞추다 일부만 맞추고 멈춘 때", async () => {
      const timeout = await dbError("P2028", "Transaction already closed");
      // 1번째(묶음)는 시간 초과로 둘로 나뉘고, 한 명은 맞춘 뒤 나머지 한 명에서 연결이 끊긴다
      const result = await deleteWhile((nth, run) => (nth === 1 ? Promise.reject(timeout) : nth === 2 ? run() : Promise.reject(new Error("연결이 끊겼습니다"))));
      expect(result).toEqual(unknown);
      expect(await synced()).toHaveLength(1);
    });

    it("다른 처리와 끝내 겹친 때", async () => {
      const conflict = await dbError("P2034");
      expect(await deleteWhile(() => Promise.reject(conflict))).toEqual(unknown);
    });
  });

  it("휴무일 둘을 동시에 추가해도 저장된 휴무일과 차감 일수가 맞는다", async () => {
    const results = await Promise.all([closed("2027-01-12", "2027-01-12"), closed("2027-01-14", "2027-01-14")]);
    expect(results.some((r) => r.ok)).toBe(true);
    // 겹쳐서 저장하지 못한 쪽은 다시 시도하라고 알려 준다
    for (const r of results) if (!r.ok) expect(r.error).toMatch(/동시에 처리되어/);
    const offs = (await db.companyDay.findMany({ where: { companyId: CO } })).map((x) => toDateOnly(x.startDate));
    const want = ["2027-01-11", "2027-01-12", "2027-01-13", "2027-01-14", "2027-01-15"].filter((x) => !offs.includes(x)).length;
    expect((await db.leaveUsage.findUniqueOrThrow({ where: { id: "ldt_l001" } })).days).toBe(want);
  });
});
