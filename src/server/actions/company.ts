"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requireUser } from "@/auth";
import { db } from "@/lib/db";
import { requireCompanyAdmin } from "@/lib/authz";
import { fromDateOnly } from "@/lib/dates";
import { companyDaySchema, dateOnlySchema, leavePolicySchema } from "@/lib/validators";
import { run, UserError } from "../action-utils";
import { syncAllLeaveGrants, syncLeaveGrants } from "../leave";

/** 연차 기준 저장 → 모든 구성원의 유효한 지급분을 새 기준으로 다시 계산 */
export async function updateLeavePolicy(input: unknown) {
  return run(async () => {
    const user = await requireUser();
    await requireCompanyAdmin(user.id);
    const policy = leavePolicySchema.parse(input);
    await db.leavePolicy.upsert({ where: { id: "default" }, create: { id: "default", ...policy }, update: policy });
    await syncAllLeaveGrants(policy);
    revalidatePath("/", "layout");
  });
}

/** 구성원 입사일 입력 (비우면 연차 지급 중단) → 그 구성원의 지급 내역을 처음부터 다시 만든다 */
export async function setHireDate(userId: string, hireDate: string | null) {
  return run(async () => {
    const user = await requireUser();
    await requireCompanyAdmin(user.id);
    const date = hireDate ? dateOnlySchema.parse(hireDate) : null;
    const target = await db.user.findUnique({ where: { id: z.string().parse(userId) }, select: { id: true } });
    if (!target) throw new UserError("구성원을 찾을 수 없습니다.");
    await db.user.update({ where: { id: target.id }, data: { hireDate: date ? fromDateOnly(date) : null } });
    await syncLeaveGrants(target.id, { rebuild: true });
    revalidatePath("/", "layout");
  });
}

/** 회사 관리자 지정·해제. 관리자는 최소 한 명 남아야 한다 */
export async function setCompanyAdmin(userId: string, value: boolean) {
  return run(async () => {
    const user = await requireUser();
    await requireCompanyAdmin(user.id);
    const flag = z.boolean().parse(value);
    await db.$transaction(async (tx) => {
      const { count } = await tx.user.updateMany({ where: { id: z.string().parse(userId) }, data: { isCompanyAdmin: flag } });
      if (count === 0) throw new UserError("구성원을 찾을 수 없습니다.");
      if (!flag && (await tx.user.count({ where: { isCompanyAdmin: true } })) === 0)
        throw new UserError("회사 관리자는 최소 한 명 있어야 합니다.");
      // 두 관리자가 동시에 서로를 해제해 관리자가 0명이 되지 않게 직렬화
    }, { isolationLevel: "Serializable" });
    revalidatePath("/", "layout");
  });
}

export async function createCompanyDay(input: unknown) {
  return run(async () => {
    const user = await requireUser();
    await requireCompanyAdmin(user.id);
    const d = companyDaySchema.parse(input);
    const row = await db.companyDay.create({
      data: { ...d, startDate: fromDateOnly(d.startDate), endDate: fromDateOnly(d.endDate), createdById: user.id },
    });
    revalidatePath("/", "layout");
    return { id: row.id };
  });
}

export async function deleteCompanyDay(id: string) {
  return run(async () => {
    const user = await requireUser();
    await requireCompanyAdmin(user.id);
    const { count } = await db.companyDay.deleteMany({ where: { id: z.string().parse(id) } });
    if (count === 0) throw new UserError("이미 삭제된 공유일입니다.");
    revalidatePath("/", "layout");
  });
}
