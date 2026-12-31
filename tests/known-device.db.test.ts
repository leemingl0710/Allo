import { type Prisma, PrismaClient } from "@prisma/client";
import { encode } from "next-auth/jwt";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { KNOWN_DEVICE_COOKIE, knownDeviceId, knownDeviceValue, readKnownDevice } from "@/lib/known-device";
import { loginRules, takeRateLimit } from "@/lib/rate-limit";

/**
 * 계정 전체 로그인 제한이 찼을 때 쿠키에 따라 달라지는 결과를 실제 DB 기록으로 확인한다.
 * 다른 DB 테스트가 제한 기록을 지워도 섞이지 않게 트랜잭션 하나 안에서 하고 되돌린다. 로컬 DB에서만 돈다.
 *   TEST_DATABASE_URL=postgresql://allo:allo@localhost:5433/<DB> npx vitest run tests/known-device.db.test.ts
 */
const url = process.env.TEST_DATABASE_URL;
if (url && !["localhost", "127.0.0.1"].includes(new URL(url).hostname)) throw new Error("TEST_DATABASE_URL은 로컬 DB만 쓸 수 있습니다.");

describe.skipIf(!url)("계정 전체 제한이 찬 계정의 로그인 (DB)", () => {
  let db: PrismaClient;
  beforeAll(() => {
    db = new PrismaClient({ datasourceUrl: url });
  });
  afterAll(() => db?.$disconnect());

  const now = new Date();
  const owner = { id: "kd-owner", sessionVersion: 1 };
  const attempt = async (tx: Prisma.TransactionClient, ip: string, cookie?: string) => {
    const deviceId = knownDeviceId(await readKnownDevice(cookie), owner);
    return (await takeRateLimit(tx, loginRules({ ip, realMail: true, account: "kd-owner", deviceId }), now)).limited;
  };

  it("같은 IP의 제한이 차도 로그인한 적 있는 기기는 자기 횟수만큼 받고, 처음 보는 기기는 막는다", async () => {
    const rollback = new Error("rollback");
    const run = db.$transaction(
      async (tx) => {
        const ip = "203.0.113.201";
        const blocked = /^로그인 시도가 너무 많습니다/;
        for (let i = 0; i < 30; i++)
          expect((await takeRateLimit(tx, loginRules({ ip, realMail: true, account: `kd-${i}` }), now)).limited).toBeNull();
        expect(await attempt(tx, ip)).toMatch(blocked);
        const cookie = await knownDeviceValue(null, owner);
        for (let i = 0; i < 10; i++) expect(await attempt(tx, ip, cookie)).toBeNull();
        expect(await attempt(tx, ip, cookie)).toMatch(blocked);
        throw rollback;
      },
      { timeout: 30_000 },
    );
    await expect(run).rejects.toBe(rollback);
  }, 40_000);

  it("로그인한 적 있는 기기만 받고, 처음 보는 기기와 맞지 않는 쿠키는 막는다", async () => {
    const rollback = new Error("rollback");
    const run = db.$transaction(
      async (tx) => {
        for (let i = 0; i < 50; i++) expect(await attempt(tx, `198.51.100.${i + 1}`)).toBeNull();
        const blocked = /^로그인 시도가 너무 많습니다/;
        const ip = "203.0.113.200";
        expect(await attempt(tx, ip)).toMatch(blocked);
        expect(await attempt(tx, ip, await knownDeviceValue(null, { ...owner, id: "kd-other" }))).toMatch(blocked);
        const forged = await encode({ token: { did: "d1", accounts: [owner] }, secret: "other-secret", salt: KNOWN_DEVICE_COOKIE });
        expect(await attempt(tx, ip, forged)).toMatch(blocked);
        expect(await attempt(tx, ip, await knownDeviceValue(null, { ...owner, sessionVersion: 0 }))).toMatch(blocked);
        expect(await attempt(tx, ip, await knownDeviceValue(null, owner))).toBeNull();
        throw rollback;
      },
      { timeout: 30_000 },
    );
    await expect(run).rejects.toBe(rollback);
  }, 40_000);
});
