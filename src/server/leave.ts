import "server-only";
import { Prisma } from "@prisma/client";
import { db } from "@/lib/db";
import { isLeaveEnabled } from "@/lib/company";
import { getHolidaysBetween } from "@/lib/holidays";
import { appToday, fromDateOnly, toDateOnly } from "@/lib/dates";
import {
  canCancelLeave,
  chargedLeaveDays,
  computeLeaveGrants,
  DEFAULT_LEAVE_POLICY,
  describePolicy,
  grantKey,
  nextLeaveGrant,
  planGrantSync,
  summarizeLeave,
  type LeavePolicyInput,
} from "@/lib/leave";
import { UserError } from "./action-utils";

type Client = Prisma.TransactionClient | typeof db;

/** 연차 기준의 주인: 회사, 또는 회사가 없는 개인 계정 */
export type LeavePolicyOwner = { companyId: string } | { userId: string };

/** 연차 사용 여부(isLeaveEnabled)를 정하는 데 필요한 칸 */
export const leaveEnabledSelect = { companyId: true, leaveEnabled: true, company: { select: { leaveEnabled: true } } } satisfies Prisma.UserSelect;

/** requireUser()가 읽어 둔 값으로: 연차 기능이 꺼져 있으면 거절한다 (다시 조회하지 않는다) */
export function assertLeaveEnabled(user: Parameters<typeof isLeaveEnabled>[0]) {
  if (!isLeaveEnabled(user)) throw new UserError("연차 기능이 꺼져 있습니다.");
}

/** 연차를 만들거나 바꾸는 액션에서: 지금 DB 값으로 확인해 꺼져 있으면 거절한다 (트랜잭션 안의 재확인에도 쓴다) */
export async function requireLeaveEnabled(userId: string, client: Client = db) {
  assertLeaveEnabled(await client.user.findUniqueOrThrow({ where: { id: userId }, select: leaveEnabledSelect }));
}

/** 개인 계정의 연차 기록이 있는지 (입사일, 또는 보관되지 않은 개인 지급·사용 내역) */
export async function hasPersonalLeave(client: Client, userId: string) {
  const [me, grant, usage] = await Promise.all([
    client.user.findUniqueOrThrow({ where: { id: userId }, select: { hireDate: true } }),
    client.leaveGrant.findFirst({ where: { userId, companyId: null, archivedAt: null }, select: { id: true } }),
    client.leaveUsage.findFirst({ where: { userId, companyId: null, archivedAt: null }, select: { id: true } }),
  ]);
  return !!(me.hireDate || grant || usage);
}

/** 그 사용자의 연차 범위: 회사 소속이면 그 회사, 아니면 개인 (null) */
export const policyOwnerOf = (userId: string, companyId: string | null): LeavePolicyOwner =>
  companyId ? { companyId } : { userId };

/** 회사 또는 개인 계정의 연차 기준 (저장한 적 없으면 기본값) */
export async function getLeavePolicy(owner: LeavePolicyOwner, client: Client = db): Promise<LeavePolicyInput> {
  const p = await client.leavePolicy.findUnique({ where: owner });
  if (!p) return DEFAULT_LEAVE_POLICY;
  const { basis, fiscalYearStartMonth, baseDays, incrementEveryYears, incrementDays, maxDays, firstYearMonthly } = p;
  return { basis, fiscalYearStartMonth, baseDays, incrementEveryYears, incrementDays, maxDays, firstYearMonthly };
}

const isConflict = (e: unknown) => e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2034";

/**
 * 연차 기준과 입사일에 맞춰 지금 범위(소속 회사, 없으면 개인 계정)의 지급 내역(LeaveGrant)을 맞춘다. 규칙은 planGrantSync.
 * 예전 회사(또는 보관한 개인 기록)의 지급 내역은 건드리지 않는다.
 * 대부분은 바꿀 것이 없으므로 먼저 트랜잭션 없이 읽어서 확인하고, 바꿀 것이 있을 때만 쓴다.
 * 쓸 때는 입사일 · 기준 읽기부터 쓰기까지 한 Serializable 트랜잭션이라, 동시에 바뀐 입사일로 계산한 옛 지급분이 섞이지 않는다.
 * 충돌하면 몇 번 다시 시도하고, 그래도 겹치면 P2034를 던진다 (액션에서는 run()이 안내 문구로 바꾼다).
 * 지급 내역을 바꿨으면 true를 돌려준다.
 */
export async function syncLeaveGrants(userId: string, opts: { rebuild?: boolean; today?: string } = {}): Promise<boolean> {
  const today = opts.today ?? appToday();
  if (!opts.rebuild && !hasChanges(await planGrantSyncIn(db, userId, today))) return false;
  for (let attempt = 1; ; attempt++) {
    try {
      return await db.$transaction(
        async (tx) => {
          const plan = await planGrantSyncIn(tx, userId, today, opts.rebuild);
          if (!hasChanges(plan)) return false;
          await applyGrantSync(tx, plan);
          return true;
        },
        { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
      );
    } catch (e) {
      if (!isConflict(e) || attempt >= 3) throw e;
    }
  }
}

type GrantSyncPlan = ReturnType<typeof planGrantSync> & { userId: string; companyId: string | null };

const hasChanges = (p: GrantSyncPlan | null): p is GrantSyncPlan =>
  !!p && (p.deletes.length > 0 || p.updates.length > 0 || p.creates.length > 0);

async function planGrantSyncIn(client: Client, userId: string, today: string, rebuild?: boolean): Promise<GrantSyncPlan | null> {
  const user = await client.user.findUnique({ where: { id: userId }, select: { hireDate: true, companyId: true } });
  if (!user) return null;
  const companyId = user.companyId;
  const [policy, stored] = await Promise.all([
    getLeavePolicy(policyOwnerOf(userId, companyId), client),
    client.leaveGrant.findMany({ where: { userId, companyId, archivedAt: null } }),
  ]);
  const expected = user.hireDate ? computeLeaveGrants(policy, toDateOnly(user.hireDate), today) : [];
  const existing = stored.map((e) => ({ ...e, grantedOn: toDateOnly(e.grantedOn), expiresOn: toDateOnly(e.expiresOn) }));
  return { userId, companyId, ...planGrantSync(existing, expected, today, rebuild) };
}

async function applyGrantSync(tx: Prisma.TransactionClient, { userId, companyId, deletes, updates, creates }: GrantSyncPlan) {
  if (deletes.length) await tx.leaveGrant.deleteMany({ where: { id: { in: deletes } } });
  for (const { id, grant: g } of updates)
    await tx.leaveGrant.updateMany({ where: { id }, data: { days: g.days, expiresOn: fromDateOnly(g.expiresOn), note: g.note } });
  if (creates.length)
    await tx.leaveGrant.createMany({
      data: creates.map((g) => ({
        userId,
        companyId,
        kind: g.kind,
        grantedOn: fromDateOnly(g.grantedOn),
        expiresOn: fromDateOnly(g.expiresOn),
        days: g.days,
        note: g.note,
        autoKey: grantKey(g),
      })),
      skipDuplicates: true,
    });
}

/** 연차 기준이 바뀌었을 때 그 회사에서 입사일이 있는 구성원에게 다시 지급 */
export async function syncAllLeaveGrants(companyId: string) {
  const users = await db.user.findMany({ where: { companyId, hireDate: { not: null } }, select: { id: true } });
  for (const u of users) await syncLeaveGrants(u.id);
}

/**
 * 회사를 떠날 때: 그 회사에서의 지급 · 사용 내역은 회사 기록으로 남기되 보관 처리한다.
 * 다시 합류하면 새 재직 기간으로 처음부터 센다 (자동 지급 키는 비워 새 지급분과 겹치지 않게).
 * companyId가 null이면 개인 계정의 내역을 보관한다 (회사에 합류하며 새로 시작할 때).
 */
export async function archiveMembership(tx: Prisma.TransactionClient, companyId: string | null, userId: string) {
  await tx.$executeRaw`UPDATE "LeaveGrant" SET "archivedAt" = now(), "autoKey" = 'archived:' || "id" || ':' || "autoKey"
    WHERE "userId" = ${userId} AND "companyId" IS NOT DISTINCT FROM ${companyId} AND "archivedAt" IS NULL`;
  await tx.leaveUsage.updateMany({ where: { userId, companyId, archivedAt: null }, data: { archivedAt: new Date() } });
}

/**
 * 지급 · 사용 내역으로 잔여를 계산한다 (트랜잭션 안에서도 쓴다).
 * 소멸한 지급분도 읽어야 지난 사용분을 그 지급분에 담고, 남은 지급분의 잔여를 맞게 셀 수 있다.
 */
export async function loadLeaveBalance(client: Client, userId: string, companyId: string | null, today: string) {
  const [grants, usages] = await Promise.all([
    client.leaveGrant.findMany({ where: { userId, companyId, archivedAt: null }, orderBy: { grantedOn: "asc" } }),
    client.leaveUsage.findMany({ where: { userId, companyId, archivedAt: null, status: "USED" }, orderBy: { startDate: "asc" } }),
  ]);
  const g = grants.map((x) => ({ ...x, grantedOn: toDateOnly(x.grantedOn), expiresOn: toDateOnly(x.expiresOn) }));
  const u = usages.map((x) => ({ ...x, startDate: toDateOnly(x.startDate), endDate: toDateOnly(x.endDate) }));
  return { grants: g, usages: u, summary: summarizeLeave(g, u, today) };
}

/** [start, end] 범위의 쉬는 날: 법정 공휴일 · 대체공휴일 + 그 회사 휴무일(CLOSED). 회사 행사일(EVENT)은 근무일. 개인 계정(null)은 공휴일만 */
export async function getDayOffChecker(client: Client, companyId: string | null, start: string, end: string) {
  const endExclusive = toDateOnly(new Date(fromDateOnly(end).getTime() + 86_400_000));
  const off = new Set(getHolidaysBetween(start, endExclusive).map((h) => h.date));
  if (!companyId) return (d: string) => off.has(d);
  const closed = await client.companyDay.findMany({
    where: { companyId, kind: "CLOSED", startDate: { lte: fromDateOnly(end) }, endDate: { gte: fromDateOnly(start) } },
    select: { startDate: true, endDate: true },
  });
  for (const c of closed)
    for (let t = c.startDate.getTime(); t <= c.endDate.getTime(); t += 86_400_000) off.add(toDateOnly(new Date(t)));
  return (d: string) => off.has(d);
}

/**
 * 회사 휴무일을 바꾸거나 연차를 취소한 뒤: [start, end]와 겹치는 그 회사(userId를 주면 그 사람)의 사용 중인 연차의 차감 일수를 다시 센다.
 * companyId가 null이면 개인 계정의 연차다 (이때는 userId를 꼭 준다).
 * 차감 일수는 등록할 때 저장해 두므로, 휴무일이 생기거나 없어지면 맞춰 줘야 한다.
 * 같은 사람의 연차 둘이 같은 날을 덮으면 그날은 먼저 등록한 연차에서만 센다 (chargedLeaveDays).
 * 휴무일만 남아 0일이 되면 0일로 둔다 (기록은 남기고 차감만 없어짐). 일수가 바뀐 사람들의 id를 돌려준다.
 */
export async function recountLeaveDays(tx: Prisma.TransactionClient, companyId: string | null, start: string, end: string, userId?: string) {
  const live = { companyId, archivedAt: null, status: "USED" as const, ...(userId ? { userId } : {}) };
  const affected = await tx.leaveUsage.findMany({
    where: { ...live, startDate: { lte: fromDateOnly(end) }, endDate: { gte: fromDateOnly(start) } },
    select: { id: true, userId: true, startDate: true, endDate: true },
  });
  if (affected.length === 0) return [];
  const from = toDateOnly(new Date(Math.min(...affected.map((r) => r.startDate.getTime()))));
  const to = toDateOnly(new Date(Math.max(...affected.map((r) => r.endDate.getTime()))));
  // 다시 세는 연차와 같은 날을 덮을 수 있는 그 사람들의 다른 연차까지 읽는다
  const rows = await tx.leaveUsage.findMany({
    where: { ...live, userId: { in: [...new Set(affected.map((r) => r.userId))] }, startDate: { lte: fromDateOnly(to) }, endDate: { gte: fromDateOnly(from) } },
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
  });
  const isDayOff = await getDayOffChecker(tx, companyId, from, to);
  const ids = new Set(affected.map((r) => r.id));
  const changed = new Set<string>();
  for (const userId of new Set(rows.map((r) => r.userId))) {
    const mine = rows.filter((r) => r.userId === userId);
    const days = chargedLeaveDays(mine.map((r) => ({ id: r.id, unit: r.unit, startDate: toDateOnly(r.startDate), endDate: toDateOnly(r.endDate) })), isDayOff);
    for (const r of mine) {
      const d = days.get(r.id)!;
      if (!ids.has(r.id) || d === r.days) continue;
      await tx.leaveUsage.update({ where: { id: r.id }, data: { days: d } });
      changed.add(userId);
    }
  }
  return [...changed];
}

/** 홈 대시보드: 오늘 기준 연차 지급 · 사용 · 잔여. 회사가 없으면 개인 계정의 연차 (personal: true) */
export async function getLeaveSummary(userId: string, today = appToday()) {
  const me = await db.user.findUniqueOrThrow({ where: { id: userId }, select: { companyId: true, hireDate: true } });
  // 입사 기념일이 지나 새로 지급될 몫이 있으면 여기서 채운다 (대부분은 바꿀 것이 없어 읽기만 한다).
  // 잔여는 맞추기와 함께 읽고, 지급 내역이 바뀌었을 때만 다시 읽는다.
  // 다른 연차 처리와 계속 겹치면 이번 화면에서는 건너뛴다 (다음에 열 때 다시 맞춘다)
  const [policy, synced, loaded] = await Promise.all([
    getLeavePolicy(policyOwnerOf(userId, me.companyId)),
    syncLeaveGrants(userId, { today }).catch((e) => {
      if (!isConflict(e)) throw e;
      return false;
    }),
    loadLeaveBalance(db, userId, me.companyId, today),
  ]);
  const { grants, usages, summary } = synced ? await loadLeaveBalance(db, userId, me.companyId, today) : loaded;
  const hireDate = me.hireDate ? toDateOnly(me.hireDate) : null;
  const inWindow = (d: string) => !!summary.windowStart && !!summary.windowEnd && d >= summary.windowStart && d < summary.windowEnd;
  return {
    personal: !me.companyId,
    hireDate,
    policyText: describePolicy(policy),
    granted: summary.granted,
    used: summary.used,
    remaining: summary.remaining,
    expiresOn: summary.expiresOn,
    grants: grants
      .filter((g) => g.grantedOn <= today && today < g.expiresOn)
      .map((g) => ({ id: g.id, kind: g.kind, grantedOn: g.grantedOn, expiresOn: g.expiresOn, days: g.days, note: g.note })),
    usages: usages
      .filter((u) => inWindow(u.startDate))
      .map((u) => ({ id: u.id, unit: u.unit, startDate: u.startDate, endDate: u.endDate, days: u.days, canCancel: canCancelLeave(u, today) })),
    next: hireDate ? nextLeaveGrant(policy, hireDate, today) : null,
  };
}
export type LeaveSummary = Awaited<ReturnType<typeof getLeaveSummary>>;
