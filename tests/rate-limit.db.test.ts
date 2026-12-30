import { randomUUID } from "node:crypto";
import { PrismaClient } from "@prisma/client";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { type RateRule, takeRateLimit } from "@/lib/rate-limit";

/**
 * DB 함수 take_rate_limit을 실제 DB로 확인한다. 로컬 DB에서만 돈다.
 *   TEST_DATABASE_URL=postgresql://allo:allo@localhost:5433/<DB> npx vitest run tests/rate-limit.db.test.ts
 */
const url = process.env.TEST_DATABASE_URL;
if (url && !["localhost", "127.0.0.1"].includes(new URL(url).hostname)) throw new Error("TEST_DATABASE_URL은 로컬 DB만 쓸 수 있습니다.");

const MIN = 60_000;
const HOUR = 60 * MIN;

describe.skipIf(!url)("요청 제한 함수 (DB)", () => {
  let db: PrismaClient;
  const prefix = `test-${randomUUID()}`;
  beforeAll(() => {
    db = new PrismaClient({ datasourceUrl: url });
  });
  afterAll(async () => {
    await db?.rateLimitHit.deleteMany({ where: { key: { startsWith: prefix } } });
    await db?.$disconnect();
  });

  const rule = (name: string, ...windows: RateRule["windows"]): RateRule => ({
    key: `${prefix}:${name}`,
    windows,
    message: (ms) => `${name} ${ms}`,
  });
  const count = (r: RateRule) => db.rateLimitHit.count({ where: { key: r.key } });

  it("동시에 30번 보내도 정해진 10번까지만 통과하고, 통과한 만큼만 기록한다", async () => {
    // 뒤의 제한은 요청마다 다르게 두어, 함께 쓰는 제한 하나만으로 지켜지는지 본다
    const shared = rule("shared", { ms: 10 * MIN, max: 10 });
    const results = await Promise.all(
      Array.from({ length: 30 }, (_, i) => takeRateLimit(db, [shared, rule(`own-${i}`, { ms: 10 * MIN, max: 10 })])),
    );
    expect(results.filter((r) => r.limited === null)).toHaveLength(10);
    expect(await count(shared)).toBe(10);
  });

  it("창마다 남은 시간을 재서 가장 긴 쪽을 알리고, 자리가 나면 다시 받는다", async () => {
    const t0 = Date.now();
    const at = (ms: number) => new Date(t0 + ms);
    const r = rule("windows", { ms: 10 * MIN, max: 2 }, { ms: HOUR, max: 3 });
    const take = async (ms: number) => (await takeRateLimit(db, [r], at(ms))).limited;
    expect(await take(0)).toBeNull();
    expect(await take(MIN)).toBeNull();
    expect(await take(2 * MIN)).toBe(`windows ${8 * MIN}`);
    expect(await take(10 * MIN - 1)).toBe("windows 1");
    expect(await take(10 * MIN)).toBeNull();
    expect(await take(10 * MIN + 1)).toBe(`windows ${50 * MIN - 1}`); // 두 창이 모두 찼으면 긴 쪽
    expect(await take(HOUR)).toBeNull();
    expect(await count(r)).toBe(4); // 거절된 요청은 세지 않는다
  });

  it("앞의 제한부터 확인하고, 하나라도 걸리면 아무것도 기록하지 않는다", async () => {
    const [open, full, later] = ["open", "full", "later"].map((name) => rule(name, { ms: MIN, max: 1 }));
    const now = new Date();
    expect((await takeRateLimit(db, [full, later], now)).limited).toBeNull();
    expect((await takeRateLimit(db, [open, full, later], now)).limited).toBe(`full ${MIN}`);
    expect(await count(open)).toBe(0);
  });

  it("잠금이 풀리지 않으면 끝없이 기다리지 않고 오류로 끝난다", { timeout: 40_000 }, async () => {
    const r = rule("stuck", { ms: MIN, max: 10 });
    await db.$transaction(
      async (tx) => {
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`rate:${r.key}`}))`;
        await expect(takeRateLimit(db, [r])).rejects.toThrow(/lock timeout/);
      },
      { timeout: 30_000 },
    );
    expect((await takeRateLimit(db, [r])).limited).toBeNull();
  });

  it("돌려준 id로 기록을 지우면 그만큼 다시 받는다", async () => {
    const r = rule("refund", { ms: MIN, max: 1 });
    const taken = await takeRateLimit(db, [r]);
    if (taken.limited !== null) throw new Error("첫 요청은 통과해야 한다");
    const [row] = await db.rateLimitHit.findMany({ where: { id: { in: taken.hitIds } } });
    expect(Math.abs(row.createdAt.getTime() - Date.now())).toBeLessThan(MIN); // 앱과 같은 UTC 기준
    expect((await takeRateLimit(db, [r])).limited).not.toBeNull();
    await db.rateLimitHit.deleteMany({ where: { id: { in: taken.hitIds } } });
    expect((await takeRateLimit(db, [r])).limited).toBeNull();
  });
});
