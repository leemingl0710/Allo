"use server";

import { randomBytes } from "node:crypto";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requireUser } from "@/auth";
import { db } from "@/lib/db";
import { ForbiddenError, requireCompanyAdmin, requireSameCompanyMember } from "@/lib/authz";
import { appToday, fromDateOnly, toDateOnly } from "@/lib/dates";
import { activeInvite, demoteBlock, inviteExpiry, isInviteCode, leaveCompanyBlock, makeInviteCode } from "@/lib/company";
import { companyDaySchema, companyNameSchema, dateOnlySchema, leavePolicySchema } from "@/lib/validators";
import { run, UserError } from "../action-utils";
import { archiveMembership, findOverdrawn, hasPersonalLeave, recountLeaveDays, requireLeaveEnabled, syncAllLeaveGrants, syncLeaveGrants } from "../leave";
import { revalidateLeave } from "../revalidate";
import type { Prisma } from "@prisma/client";

const id = z.string().min(1);

/** 연차 기준 저장 → 이 회사 구성원의 유효한 지급분을 새 기준으로 다시 계산 */
export async function updateLeavePolicy(input: unknown) {
  return run(async () => {
    const user = await requireUser();
    const companyId = await requireCompanyAdmin(user.id);
    await requireLeaveEnabled(user.id);
    const policy = leavePolicySchema.parse(input);
    await db.leavePolicy.upsert({ where: { companyId }, create: { companyId, ...policy }, update: policy });
    await syncAllLeaveGrants(companyId);
    revalidateLeave();
  });
}

/** 회사 전체의 연차 기능 켜기 · 끄기 (관리자). 꺼도 연차 기록은 그대로 두어 다시 켜면 이어진다 */
export async function setCompanyLeaveEnabled(enabled: boolean) {
  return run(async () => {
    const user = await requireUser();
    const companyId = await requireCompanyAdmin(user.id);
    await db.company.update({ where: { id: companyId }, data: { leaveEnabled: z.boolean().parse(enabled) } });
    revalidateLeave();
  });
}

/** 개인 계정의 연차 기능 켜기 · 끄기 (회사 구성원은 관리자가 정한다) */
export async function setMyLeaveEnabled(enabled: boolean) {
  return run(async () => {
    const user = await requireUser();
    const { count } = await db.user.updateMany({ where: { id: user.id, companyId: null }, data: { leaveEnabled: z.boolean().parse(enabled) } });
    if (count === 0) throw new UserError("회사 구성원의 연차 사용 여부는 회사 관리자가 정합니다.");
    revalidateLeave();
  });
}

export async function renameCompany(name: string) {
  return run(async () => {
    const user = await requireUser();
    const companyId = await requireCompanyAdmin(user.id);
    await db.company.update({ where: { id: companyId }, data: { name: companyNameSchema.parse(name) } });
    revalidateLeave();
  });
}

/** 같은 회사 구성원의 입사일 (비우면 연차 지급 중단) → 그 구성원의 지급 내역을 처음부터 다시 만든다 */
export async function setHireDate(userId: string, hireDate: string | null) {
  return run(async () => {
    const user = await requireUser();
    const companyId = await requireCompanyAdmin(user.id);
    await requireLeaveEnabled(user.id);
    const target = await requireSameCompanyMember(companyId, id.parse(userId));
    const date = hireDate ? dateOnlySchema.parse(hireDate) : null;
    // 확인 뒤 다른 회사로 옮겼으면 바꾸지 않는다 (회사 조건을 쓰기에 함께 건다)
    const { count } = await db.user.updateMany({ where: { id: target.id, companyId }, data: { hireDate: date ? fromDateOnly(date) : null } });
    if (count === 0) throw new ForbiddenError("같은 회사 구성원이 아닙니다.");
    await syncLeaveGrants(target.id, { rebuild: true });
    revalidateLeave();
  });
}

/** 같은 회사 구성원을 관리자로 지정·해제. 관리자는 최소 한 명 남아야 한다 */
export async function setCompanyAdmin(userId: string, value: boolean) {
  return run(async () => {
    const user = await requireUser();
    const companyId = await requireCompanyAdmin(user.id);
    const flag = z.boolean().parse(value);
    const target = await requireSameCompanyMember(companyId, id.parse(userId));
    await db.$transaction(
      async (tx) => {
        const { count } = await tx.user.updateMany({ where: { id: target.id, companyId }, data: { isCompanyAdmin: flag } });
        if (count === 0) throw new ForbiddenError("같은 회사 구성원이 아닙니다.");
        const block = flag ? null : demoteBlock(await tx.user.count({ where: { companyId, isCompanyAdmin: true } }));
        if (block) throw new UserError(block);
      },
      // 두 관리자가 동시에 서로를 해제해 관리자가 0명이 되지 않게 직렬화
      { isolationLevel: "Serializable" },
    );
    revalidateLeave();
  });
}

/**
 * 회사를 떠나는 공통 처리: 소속·관리자·입사일을 지우고 연차 내역은 회사 기록으로 보관한다.
 * 마지막 구성원이 나가도 회사(와 그 기록)는 지우지 않고 초대만 끈다.
 */
async function detachMember(tx: Prisma.TransactionClient, companyId: string, userId: string) {
  const [target, adminCount, memberCount] = await Promise.all([
    tx.user.findUniqueOrThrow({ where: { id: userId }, select: { isCompanyAdmin: true, companyId: true } }),
    tx.user.count({ where: { companyId, isCompanyAdmin: true } }),
    tx.user.count({ where: { companyId } }),
  ]);
  if (target.companyId !== companyId) throw new UserError("이미 회사를 떠난 구성원입니다.");
  const block = leaveCompanyBlock({ isAdmin: target.isCompanyAdmin, adminCount, memberCount });
  if (block) throw new UserError(block);
  await tx.user.update({ where: { id: userId }, data: { companyId: null, isCompanyAdmin: false, hireDate: null } });
  await archiveMembership(tx, companyId, userId);
  if (memberCount === 1) await tx.company.update({ where: { id: companyId }, data: { inviteCode: null, inviteExpiresAt: null } });
}

/** 관리자가 같은 회사 구성원을 내보낸다 (본인은 '회사 나가기'로). 그 사람이 알던 초대 링크도 함께 끈다 */
export async function removeMember(userId: string) {
  return run(async () => {
    const user = await requireUser();
    const companyId = await requireCompanyAdmin(user.id);
    const target = await requireSameCompanyMember(companyId, id.parse(userId));
    if (target.id === user.id) throw new UserError("본인은 '회사 나가기'로 나갈 수 있습니다.");
    await db.$transaction(
      async (tx) => {
        await detachMember(tx, companyId, target.id);
        await tx.company.update({ where: { id: companyId }, data: { inviteCode: null, inviteExpiresAt: null } });
      },
      { isolationLevel: "Serializable" },
    );
    revalidateLeave();
  });
}

/** 본인이 회사에서 나간다. 지급·사용 내역은 그 회사 기록으로 남는다 */
export async function leaveCompany() {
  return run(async () => {
    const user = await requireUser();
    if (!user.companyId) throw new UserError("속한 회사가 없습니다.");
    const companyId = user.companyId;
    await db.$transaction((tx) => detachMember(tx, companyId, user.id), { isolationLevel: "Serializable" });
    revalidateLeave();
  });
}

/** 초대 링크 만들기(기한은 INVITE_DAYS일, 다시 만들면 예전 링크는 더 이상 쓸 수 없음) / 끄기 */
export async function setInvite(enabled: boolean) {
  return run(async () => {
    const user = await requireUser();
    const companyId = await requireCompanyAdmin(user.id);
    const inviteCode = z.boolean().parse(enabled) ? makeInviteCode((n) => randomBytes(n)) : null;
    await db.$transaction(async (tx) => {
      // 내보내기와 겹쳐도 이미 회사를 떠난 사람이 링크를 바꾸지 못하게, 회사를 잠근 뒤 다시 확인한다 (내보내기도 회사 줄을 고친다)
      await tx.$executeRaw`SELECT 1 FROM "Company" WHERE "id" = ${companyId} FOR NO KEY UPDATE`;
      const me = await tx.user.findUniqueOrThrow({ where: { id: user.id }, select: { companyId: true, isCompanyAdmin: true } });
      if (me.companyId !== companyId || !me.isCompanyAdmin) throw new ForbiddenError("회사 관리자만 할 수 있습니다.");
      await tx.company.update({ where: { id: companyId }, data: { inviteCode, inviteExpiresAt: inviteCode ? inviteExpiry() : null } });
    });
    revalidatePath("/settings");
    return { inviteCode };
  });
}

const joinModeSchema = z.enum(["carry", "fresh"]);
export type JoinMode = z.infer<typeof joinModeSchema>;

/**
 * 초대 링크로 합류. 한 사람은 한 회사에만 속한다.
 * 개인 계정으로 관리하던 연차가 있으면 mode로 정한다:
 * - carry: 입사일·지급·사용 내역을 그대로 회사로 옮기고, 회사 기준으로 다시 계산
 * - fresh: 개인 기록은 보관하고 입사일을 비운다 (회사 관리자가 입력)
 * mode 없이 부르면 합류하지 않고 needsChoice를 돌려준다.
 */
export async function joinCompany(code: string, mode?: JoinMode) {
  return run(async () => {
    const user = await requireUser();
    if (!isInviteCode(code)) throw new UserError("초대 링크가 올바르지 않습니다.");
    const choice = mode === undefined ? undefined : joinModeSchema.parse(mode);
    const result = await db.$transaction(
      async (tx) => {
        const company = await tx.company.findUnique({ where: activeInvite(code), select: { id: true, name: true } });
        if (!company) throw new UserError("초대 링크가 만료되었거나 꺼져 있습니다. 회사 관리자에게 새 링크를 받으세요.");
        const { name } = company;
        const me = await tx.user.findUniqueOrThrow({ where: { id: user.id }, select: { companyId: true } });
        if (me.companyId === company.id) return { name, joined: false as const };
        if (me.companyId) throw new UserError("이미 다른 회사에 속해 있습니다. 먼저 설정에서 회사를 나간 뒤 합류하세요.");
        const personal = await hasPersonalLeave(tx, user.id);
        if (personal && !choice) return { name, needsChoice: true as const };
        if (personal && choice === "carry") {
          const range = await tx.leaveUsage.aggregate({
            where: { userId: user.id, companyId: null, archivedAt: null },
            _min: { startDate: true },
            _max: { endDate: true },
          });
          await tx.leaveGrant.updateMany({ where: { userId: user.id, companyId: null, archivedAt: null }, data: { companyId: company.id } });
          await tx.leaveUsage.updateMany({ where: { userId: user.id, companyId: null, archivedAt: null }, data: { companyId: company.id } });
          await tx.user.update({ where: { id: user.id }, data: { companyId: company.id } });
          // 회사 휴무일이 끼면 차감 일수가 달라진다
          if (range._min.startDate && range._max.endDate) {
            await recountLeaveDays(tx, company.id, toDateOnly(range._min.startDate), toDateOnly(range._max.endDate), user.id);
          }
        } else {
          if (personal) await archiveMembership(tx, null, user.id);
          await tx.user.update({ where: { id: user.id }, data: { companyId: company.id, hireDate: null } });
        }
        return { name, joined: true as const, carried: personal && choice === "carry" };
      },
      // 확인과 합류 사이에 링크가 꺼지거나, 다른 회사에 들어가거나 연차를 등록하지 않게 직렬화
      { isolationLevel: "Serializable" },
    );
    if ("needsChoice" in result) return { name: result.name, needsChoice: true };
    // 옮겨 온 지급분을 회사 연차 기준으로 맞춘다
    if (result.joined && result.carried) await syncLeaveGrants(user.id);
    revalidateLeave();
    return { name: result.name, needsChoice: false };
  });
}

/** 개인 계정의 입사일 (회사 구성원은 관리자가 입력) → 지급 내역을 처음부터 다시 만든다 */
export async function setMyHireDate(hireDate: string | null) {
  return run(async () => {
    const user = await requireUser();
    await requireLeaveEnabled(user.id);
    const date = hireDate ? dateOnlySchema.parse(hireDate) : null;
    const { count } = await db.user.updateMany({ where: { id: user.id, companyId: null }, data: { hireDate: date ? fromDateOnly(date) : null } });
    if (count === 0) throw new UserError("회사 구성원의 입사일은 회사 관리자가 입력합니다.");
    await syncLeaveGrants(user.id, { rebuild: true });
    revalidateLeave();
  });
}

/** 개인 계정의 연차 기준 저장 → 유효한 지급분을 새 기준으로 다시 계산 */
export async function updateMyLeavePolicy(input: unknown) {
  return run(async () => {
    const user = await requireUser();
    const policy = leavePolicySchema.parse(input);
    const me = await db.user.findUniqueOrThrow({ where: { id: user.id }, select: { companyId: true } });
    if (me.companyId) throw new UserError("회사 구성원의 연차 기준은 회사 관리자가 정합니다.");
    await requireLeaveEnabled(user.id);
    await db.leavePolicy.upsert({ where: { userId: user.id }, create: { userId: user.id, ...policy }, update: policy });
    await syncLeaveGrants(user.id);
    revalidateLeave();
  });
}

export async function createCompanyDay(input: unknown) {
  return run(async () => {
    const user = await requireUser();
    const companyId = await requireCompanyAdmin(user.id);
    const d = companyDaySchema.parse(input);
    // 휴무일이 생기면 그 기간에 이미 등록한 연차의 차감 일수가 줄어든다
    const row = await db.$transaction(
      async (tx) => {
        const created = await tx.companyDay.create({
          data: { ...d, companyId, startDate: fromDateOnly(d.startDate), endDate: fromDateOnly(d.endDate), createdById: user.id },
        });
        if (created.kind === "CLOSED") await recountLeaveDays(tx, companyId, d.startDate, d.endDate);
        return created;
      },
      { isolationLevel: "Serializable" },
    );
    revalidateLeave();
    return { id: row.id };
  });
}

export async function deleteCompanyDay(dayId: string) {
  return run(async () => {
    const user = await requireUser();
    const companyId = await requireCompanyAdmin(user.id);
    // 다른 회사의 공유일 id를 넘겨도 지워지지 않게 회사로 함께 거른다
    // 휴무일이 없어지면 그 기간에 이미 등록한 연차의 차감 일수가 늘어난다.
    // 막지는 않고, 그 때문에 잔여를 넘게 된 구성원을 관리자에게 알려 준다.
    // 연차 기능이 꺼져 있어도 기록은 맞춰 두므로 알린다 (다시 켠 뒤에는 알릴 기회가 없다)
    const today = appToday();
    const changed = await db.$transaction(
      async (tx) => {
        const day = await tx.companyDay.findFirst({ where: { id: id.parse(dayId), companyId } });
        const { count } = day ? await tx.companyDay.deleteMany({ where: { id: day.id, companyId } }) : { count: 0 };
        if (!day || count === 0) throw new ForbiddenError("이 회사의 공유일이 아니거나 이미 삭제되었습니다.");
        if (day.kind !== "CLOSED") return [];
        return recountLeaveDays(tx, companyId, toDateOnly(day.startDate), toDateOnly(day.endDate));
      },
      { isolationLevel: "Serializable" },
    );
    // 휴무일은 이미 지웠으므로, 잔여를 세지 못해도 삭제가 실패한 것으로 알리지 않는다.
    // 대신 '넘은 사람이 없음'과 구분되게 확인하지 못했다고 알린다
    let overdrawnUnknown = false;
    const overdrawn = await findOverdrawn(companyId, changed, today).catch((e) => {
      console.error(e);
      overdrawnUnknown = true;
      return [];
    });
    revalidateLeave();
    return { overdrawn, overdrawnUnknown };
  });
}
