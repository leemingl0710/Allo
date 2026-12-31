import { PrismaClient } from "@prisma/client";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { INVITE_DAYS } from "@/lib/company";

/**
 * 회사 초대 링크의 기한과, 구성원을 내보낸 뒤의 링크 상태를 실제 DB에서 확인한다.
 * 데이터를 쓰므로 TEST_DATABASE_URL을 직접 준 때만, 로컬 DB에서만 돈다.
 *   TEST_DATABASE_URL=postgresql://allo:allo@localhost:5433/<DB> npx vitest run tests/company-invite.db.test.ts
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

const CO = "cit_co";
const GONE = { ok: false, error: "초대 링크가 만료되었거나 꺼져 있습니다. 회사 관리자에게 새 링크를 받으세요." };

describe.skipIf(!url)("회사 초대 링크 (DB)", () => {
  let db: PrismaClient;
  let company: typeof import("@/server/actions/company");
  const clean = async () => {
    await db.company.deleteMany({ where: { id: CO } });
    await db.user.deleteMany({ where: { id: { startsWith: "cit_" } } });
  };

  beforeAll(async () => {
    db = new PrismaClient({ datasourceUrl: url });
    (globalThis as unknown as { prisma?: PrismaClient }).prisma = db;
    company = await import("@/server/actions/company");
  });
  afterAll(async () => {
    if (!db) return;
    await clean();
    await db.$disconnect();
  });
  beforeEach(async () => {
    await clean();
    await db.company.create({ data: { id: CO, name: CO } });
    await db.user.createMany({
      data: ["admin", "admin2", "member", "guest"].map((n) => ({
        id: `cit_${n}`, email: `cit_${n}@test.local`, name: n, passwordHash: "x", companyId: n === "guest" ? null : CO, isCompanyAdmin: n.startsWith("admin"),
      })),
    });
  });

  const as = <T>(who: string, action: () => Promise<T>) => {
    login.id = `cit_${who}`;
    return action();
  };
  const makeLink = async () => {
    const res = await as("admin", () => company.setInvite(true));
    return res.ok ? res.data!.inviteCode! : "";
  };
  const companyOf = async (who: string) => (await db.user.findUniqueOrThrow({ where: { id: `cit_${who}` } })).companyId;

  it("링크로 합류할 수 있고, 기한이 지나면 합류할 수 없다", async () => {
    const code = await makeLink();
    const { inviteExpiresAt } = await db.company.findUniqueOrThrow({ where: { id: CO } });
    expect(Math.round((inviteExpiresAt!.getTime() - Date.now()) / 86_400_000)).toBe(INVITE_DAYS);
    for (const at of [new Date(Date.now() - 1000), null]) {
      await db.company.update({ where: { id: CO }, data: { inviteExpiresAt: at } });
      expect(await as("guest", () => company.joinCompany(code))).toEqual(GONE);
    }
    expect(await companyOf("guest")).toBeNull();
    await db.company.update({ where: { id: CO }, data: { inviteExpiresAt } });
    expect(await as("guest", () => company.joinCompany(code))).toMatchObject({ ok: true, data: { name: CO, needsChoice: false } });
    expect(await companyOf("guest")).toBe(CO);
  });

  it("구성원을 내보내면 쓰던 링크가 꺼지고, 새 링크로는 다시 합류할 수 있다", async () => {
    const code = await makeLink();
    expect(await as("admin", () => company.removeMember("cit_member"))).toMatchObject({ ok: true });
    expect(await db.company.findUniqueOrThrow({ where: { id: CO } })).toMatchObject({ inviteCode: null, inviteExpiresAt: null });
    expect(await as("member", () => company.joinCompany(code))).toEqual(GONE);
    expect(await companyOf("member")).toBeNull();
    const fresh = await makeLink();
    expect(await as("member", () => company.joinCompany(fresh))).toMatchObject({ ok: true });
  });

  it("스스로 나가면 링크는 그대로다", async () => {
    const code = await makeLink();
    expect(await as("member", () => company.leaveCompany())).toMatchObject({ ok: true });
    expect(await as("member", () => company.joinCompany(code))).toMatchObject({ ok: true });
  });

  it("관리자가 아니면 링크를 만들 수 없다", async () => {
    for (const who of ["member", "guest"]) expect(await as(who, () => company.setInvite(true))).toMatchObject({ ok: false });
    await as("admin", () => company.removeMember("cit_admin2"));
    expect(await as("admin2", () => company.setInvite(true))).toMatchObject({ ok: false });
    expect((await db.company.findUniqueOrThrow({ where: { id: CO } })).inviteCode).toBeNull();
  });
});
