import "server-only";
import { Prisma, type LeaveGrant } from "@prisma/client";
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
import { isWriteConflict, UserError } from "./action-utils";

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

const byUserId = <T extends { userId: string }>(rows: T[]) => {
  const out = new Map<string, T[]>();
  for (const r of rows) {
    const mine = out.get(r.userId);
    if (mine) mine.push(r);
    else out.set(r.userId, [r]);
  }
  return out;
};

/** 부딪힌 처리끼리 똑같이 다시 시작해 또 부딪히지 않게, 시도할수록 길어지는 무작위 시간만큼 쉰다 */
const backOff = (attempt: number) => new Promise((r) => setTimeout(r, Math.random() * 20 * 2 ** attempt));

/** 트랜잭션이 제한 시간(기본 5초)을 넘겼는지. DB가 바빠 시작하지 못한 것은 나눠도 더 기다릴 뿐이라 뺀다 */
const isTxTimeout = (e: unknown) =>
  e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2028" && !e.message.includes("Unable to start a transaction");

const serializable = { isolationLevel: Prisma.TransactionIsolationLevel.Serializable };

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
      return await db.$transaction(async (tx) => {
        const plan = await planGrantSyncIn(tx, userId, today, opts.rebuild);
        if (!hasChanges(plan)) return false;
        await applyGrantSync(tx, policyOwnerOf(userId, plan.companyId), [plan]);
        return true;
      }, serializable);
    } catch (e) {
      if (!isWriteConflict(e) || attempt >= 5) throw e;
      await backOff(attempt);
    }
  }
}

type StoredGrant = Pick<LeaveGrant, "id" | "autoKey" | "grantedOn" | "expiresOn" | "days" | "note">;
type GrantSyncPlan = ReturnType<typeof planGrantSync> & { userId: string; companyId: string | null; stored: StoredGrant[] };

const hasChanges = (p: GrantSyncPlan | null): p is GrantSyncPlan =>
  !!p && (p.deletes.length > 0 || p.updates.length > 0 || p.creates.length > 0);

async function planGrantSyncIn(client: Client, userId: string, today: string, rebuild?: boolean): Promise<GrantSyncPlan | null> {
  const user = await client.user.findUnique({ where: { id: userId }, select: { id: true, hireDate: true, companyId: true } });
  if (!user) return null;
  const companyId = user.companyId;
  const [policy, stored] = await Promise.all([
    getLeavePolicy(policyOwnerOf(userId, companyId), client),
    client.leaveGrant.findMany({ where: { userId, companyId, archivedAt: null } }),
  ]);
  return planFor(user, policy, stored, today, rebuild);
}

function planFor(
  user: { id: string; hireDate: Date | null; companyId: string | null },
  policy: LeavePolicyInput,
  stored: StoredGrant[],
  today: string,
  rebuild?: boolean,
): GrantSyncPlan {
  const expected = user.hireDate ? computeLeaveGrants(policy, toDateOnly(user.hireDate), today) : [];
  const existing = stored.map((e) => ({ ...e, grantedOn: toDateOnly(e.grantedOn), expiresOn: toDateOnly(e.expiresOn) }));
  return { userId: user.id, companyId: user.companyId, stored, ...planGrantSync(existing, expected, today, rebuild) };
}

/**
 * 같은 범위(owner) 사람들의 계획을 한 번에 쓴다. 고칠 때는 달라진 칸만, 같은 값으로 바뀌는 지급분끼리 묶어 쓴다.
 * 먼저 기준을 잠가, 계산에 쓴 기준이 확정할 때까지 그대로이게 한다: 그 사이 이미 바뀌었으면 충돌로 다시 하고,
 * 지금 바꾸려는 쪽은 기다렸다가 여기서 쓴 지급 내역을 보고 다시 맞춘다.
 */
async function applyGrantSync(tx: Prisma.TransactionClient, owner: LeavePolicyOwner, plans: GrantSyncPlan[]) {
  if (plans.length === 0) return;
  if ("companyId" in owner) await tx.$queryRaw`SELECT 1 FROM "LeavePolicy" WHERE "companyId" = ${owner.companyId} FOR SHARE`;
  else await tx.$queryRaw`SELECT 1 FROM "LeavePolicy" WHERE "userId" = ${owner.userId} FOR SHARE`;

  const deletes = plans.flatMap((p) => p.deletes);
  if (deletes.length) await tx.leaveGrant.deleteMany({ where: { id: { in: deletes } } });

  const groups = new Map<string, { data: Partial<Pick<LeaveGrant, "days" | "expiresOn" | "note">>; ids: string[] }>();
  for (const p of plans) {
    const byId = new Map(p.stored.map((e) => [e.id, e]));
    for (const { id, grant: g } of p.updates) {
      const e = byId.get(id)!;
      const data = {
        ...(e.days !== g.days && { days: g.days }),
        ...(toDateOnly(e.expiresOn) !== g.expiresOn && { expiresOn: fromDateOnly(g.expiresOn) }),
        ...(e.note !== g.note && { note: g.note }),
      };
      const key = JSON.stringify(data);
      const group = groups.get(key);
      if (group) group.ids.push(id);
      else groups.set(key, { data, ids: [id] });
    }
  }
  for (const { data, ids } of groups.values()) await tx.leaveGrant.updateMany({ where: { id: { in: ids } }, data });

  const creates = plans.flatMap((p) =>
    p.creates.map((g) => ({
      userId: p.userId,
      companyId: p.companyId,
      kind: g.kind,
      grantedOn: fromDateOnly(g.grantedOn),
      expiresOn: fromDateOnly(g.expiresOn),
      days: g.days,
      note: g.note,
      autoKey: grantKey(g),
    })),
  );
  if (creates.length) await tx.leaveGrant.createMany({ data: creates, skipDuplicates: true });
}

/**
 * 회사 구성원 여럿의 지급 내역을 한 번에 맞춘다. 규칙은 syncLeaveGrants와 같다:
 * 트랜잭션 없이 읽어 바꿀 사람을 추린 뒤, 그 사람들만 Serializable 트랜잭션에서 다시 읽고 계산해 쓴다.
 * (다시 읽지 않으면 그 사이 다른 관리자가 저장한 기준이나 입사일을 옛 값으로 덮을 수 있다)
 */
async function syncCompanyGrants(companyId: string, who: Prisma.UserWhereInput, today: string) {
  const changed = await planCompanyGrantSync(db, companyId, who, today);
  await syncTogether(companyId, changed.map((p) => p.userId), today);
}

/**
 * 한 트랜잭션으로 묶어 쓰되, 다른 처리와 부딪히거나 제한 시간을 넘기면 절반씩 나눠 다시 한다.
 * 많이 묶을수록 그중 한 명의 처리와만 겹쳐도 전부 되돌려지므로, 겹친 사람만 따로 남을 때까지 나누고 한 명이면 syncLeaveGrants에 맡긴다.
 * 끝내 겹치거나 시간을 넘긴 사람이 있어도 나머지는 맞춘 뒤 던진다. 다른 오류(DB 연결 등)면 바로 멈춘다.
 */
async function syncTogether(companyId: string, userIds: string[], today: string): Promise<void> {
  if (userIds.length === 0) return;
  if (userIds.length === 1) return void (await syncLeaveGrants(userIds[0], { today }));
  try {
    await db.$transaction(
      async (tx) => applyGrantSync(tx, { companyId }, await planCompanyGrantSync(tx, companyId, { id: { in: userIds } }, today)),
      serializable,
    );
  } catch (e) {
    if (!isWriteConflict(e) && !isTxTimeout(e)) throw e;
    const half = Math.ceil(userIds.length / 2);
    let failed: unknown;
    try {
      await syncTogether(companyId, userIds.slice(0, half), today);
    } catch (e) {
      if (!isWriteConflict(e) && !isTxTimeout(e)) throw e;
      failed = e;
    }
    await syncTogether(companyId, userIds.slice(half), today);
    if (failed) throw failed;
  }
}

/** 그 회사 구성원 중 지급 내역을 바꿔야 하는 사람들의 계획 */
async function planCompanyGrantSync(client: Client, companyId: string, who: Prisma.UserWhereInput, today: string) {
  const users = await client.user.findMany({ where: { ...who, companyId }, select: { id: true, hireDate: true, companyId: true } });
  if (users.length === 0) return [];
  const [policy, grants] = await Promise.all([
    getLeavePolicy({ companyId }, client),
    client.leaveGrant.findMany({
      where: { userId: { in: users.map((u) => u.id) }, companyId, archivedAt: null },
      select: { id: true, userId: true, autoKey: true, grantedOn: true, expiresOn: true, days: true, note: true },
    }),
  ]);
  const grantsOf = byUserId(grants);
  return users.map((u) => planFor(u, policy, grantsOf.get(u.id) ?? [], today)).filter(hasChanges);
}

/** 연차 기준이 바뀌었을 때 그 회사에서 입사일이 있는 구성원에게 다시 지급 */
export async function syncAllLeaveGrants(companyId: string) {
  await syncCompanyGrants(companyId, { hireDate: { not: null } }, appToday());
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

/**
 * 휴무일을 지운 뒤: userIds 중 잔여를 넘게 쓴 사람의 이름과 잔여 (userIds 순서대로).
 * 한동안 홈을 열지 않았거나 연차 기능이 꺼져 있었으면 지급 내역이 밀려 있으므로, 맞춘 뒤 잔여를 센다.
 * 맞추지 못한 옛 지급 내역으로 세면 넘지 않은 사람이 넘은 것으로 나올 수 있으므로, 맞추기가 실패하면 세지 않고 그대로 던진다
 * (부르는 쪽이 '확인하지 못함'으로 알린다).
 */
export async function findOverdrawn(companyId: string, userIds: string[], today: string) {
  if (userIds.length === 0) return [];
  await syncCompanyGrants(companyId, { id: { in: userIds } }, today);
  const where = { userId: { in: userIds }, companyId, archivedAt: null };
  const [grants, usages, users] = await Promise.all([
    db.leaveGrant.findMany({ where, select: { userId: true, grantedOn: true, expiresOn: true, days: true } }),
    db.leaveUsage.findMany({ where: { ...where, status: "USED" }, select: { userId: true, startDate: true, endDate: true, days: true, status: true } }),
    db.user.findMany({ where: { id: { in: userIds } }, select: { id: true, name: true } }),
  ]);
  const grantsOf = byUserId(grants);
  const usagesOf = byUserId(usages);
  const nameOf = new Map(users.map((u) => [u.id, u.name]));
  return userIds.flatMap((userId) => {
    const g = (grantsOf.get(userId) ?? []).map((x) => ({ ...x, grantedOn: toDateOnly(x.grantedOn), expiresOn: toDateOnly(x.expiresOn) }));
    const u = (usagesOf.get(userId) ?? []).map((x) => ({ ...x, startDate: toDateOnly(x.startDate), endDate: toDateOnly(x.endDate) }));
    const { remaining } = summarizeLeave(g, u, today);
    const name = nameOf.get(userId);
    return remaining < 0 && name !== undefined ? [{ name, remaining }] : [];
  });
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
 * 읽기도 호출한 쪽의 Serializable 트랜잭션(tx) 안에서 한다: 밖에서 읽으면 그 사이 등록 · 취소한 연차를 놓친다. 쓰기는 같은 일수끼리 묶는다.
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
  const byDays = new Map<number, string[]>();
  for (const [userId, mine] of byUserId(rows)) {
    const days = chargedLeaveDays(mine.map((r) => ({ id: r.id, unit: r.unit, startDate: toDateOnly(r.startDate), endDate: toDateOnly(r.endDate) })), isDayOff);
    for (const r of mine) {
      const d = days.get(r.id)!;
      if (!ids.has(r.id) || d === r.days) continue;
      const same = byDays.get(d);
      if (same) same.push(r.id);
      else byDays.set(d, [r.id]);
      changed.add(userId);
    }
  }
  for (const [days, same] of byDays) await tx.leaveUsage.updateMany({ where: { id: { in: same } }, data: { days } });
  return [...changed];
}

/** 홈 대시보드: 오늘 기준 연차 지급 · 사용 · 잔여. 회사가 없으면 개인 계정의 연차 (personal: true) */
export async function getLeaveSummary(userId: string, today = appToday()) {
  const me = await db.user.findUniqueOrThrow({ where: { id: userId }, select: { companyId: true, hireDate: true } });
  // 입사 기념일이 지나 새로 지급될 몫이 있으면 여기서 채운다 (대부분은 바꿀 것이 없어 읽기만 한다).
  // 잔여는 맞추기와 함께 읽고, 지급 내역이 바뀌었을 때만 다시 읽는다.
  // 다른 연차 처리와 계속 겹치거나 기다리다 시간을 넘기면 이번 화면에서는 건너뛴다 (다음에 열 때 다시 맞춘다)
  const [policy, synced, loaded] = await Promise.all([
    getLeavePolicy(policyOwnerOf(userId, me.companyId)),
    syncLeaveGrants(userId, { today }).catch((e) => {
      if (!isWriteConflict(e) && !isTxTimeout(e)) throw e;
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
