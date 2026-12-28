"use server";

import { revalidatePath } from "next/cache";
import { Prisma } from "@prisma/client";
import { z } from "zod";
import { requireUser } from "@/auth";
import { db } from "@/lib/db";
import { ForbiddenError } from "@/lib/authz";
import { appToday, fromDateOnly, toDateOnly } from "@/lib/dates";
import { canCancelLeave, planLeaveUsage, type LeaveRequest, type LeaveUnit } from "@/lib/leave";
import { leaveRequestSchema } from "@/lib/validators";
import { run, UserError } from "../action-utils";
import { getDayOffChecker, loadLeaveBalance, recountLeaveDays, syncLeaveGrants } from "../leave";

type Client = Prisma.TransactionClient | typeof db;

/** 등록 판단에 쓰는 지급 · 사용 내역과 그 기간의 쉬는 날 */
async function loadPlanContext(client: Client, userId: string, companyId: string | null, req: LeaveRequest, today: string) {
  const [balance, isDayOff] = await Promise.all([
    loadLeaveBalance(client, userId, companyId, today),
    getDayOffChecker(client, companyId, req.startDate, req.endDate),
  ]);
  return { ...balance, isDayOff };
}

/** 내 연차 기준으로 등록 가능 여부 · 차감 일수 · 등록 후 잔여 */
function planWith(ctx: Awaited<ReturnType<typeof loadPlanContext>>, req: LeaveRequest, today: string) {
  const { grants, usages, summary, isDayOff } = ctx;
  return planLeaveUsage(req, {
    balance: summary,
    existing: usages.filter((u) => u.endDate >= req.startDate && u.startDate <= req.endDate),
    isDayOff,
    today,
    ledger: { grants, usages },
  });
}

async function plan(client: Client, userId: string, companyId: string | null, req: LeaveRequest, today: string) {
  return planWith(await loadPlanContext(client, userId, companyId, req, today), req, today);
}

const UNITS: LeaveUnit[] = ["FULL", "AM_HALF", "PM_HALF"];

/**
 * 달력 팝오버 미리보기: 저장하지 않는다.
 * 단위를 바꿀 때 다시 묻지 않도록 종일 · 오전 반차 · 오후 반차를 한 번에 계산한다.
 * 지급 맞추기와 내역 읽기를 함께 하고, 맞추기가 지급 내역을 바꿨을 때만 다시 읽는다.
 */
export async function previewLeave(input: unknown) {
  return run(async () => {
    const user = await requireUser();
    const companyId = user.companyId;
    const req = leaveRequestSchema.parse(input);
    const today = appToday();
    const [synced, loaded] = await Promise.all([
      syncLeaveGrants(user.id, { today }),
      loadPlanContext(db, user.id, companyId, req, today),
    ]);
    const ctx = synced ? await loadPlanContext(db, user.id, companyId, req, today) : loaded;
    const remaining = ctx.summary.remaining;
    const previews = {} as Record<LeaveUnit, LeavePreview>;
    for (const unit of UNITS) {
      const result = planWith(ctx, { ...req, unit }, today);
      previews[unit] = result.ok
        ? { ok: true, days: result.days, remaining, after: result.after }
        : { ok: false, days: result.days, remaining, error: result.error };
    }
    return previews;
  });
}

export type LeavePreview = { ok: true; days: number; remaining: number; after: number } | { ok: false; days: number; remaining: number; error: string };

/** 본인 연차 등록 (승인 없이 바로 차감) */
export async function registerLeave(input: unknown) {
  return run(async () => {
    const user = await requireUser();
    const companyId = user.companyId;
    const req = leaveRequestSchema.parse(input);
    const today = appToday();
    await syncLeaveGrants(user.id, { today });
    try {
      const row = await db.$transaction(
        async (tx) => {
          // 잔여 확인과 등록을 한 번에: 두 창에서 동시에 등록해 잔여를 넘기지 않게 직렬화
          // 확인한 뒤 회사에 들어가거나 나갔으면 등록하지 않는다
          const me = await tx.user.findUniqueOrThrow({ where: { id: user.id }, select: { companyId: true } });
          if (me.companyId !== companyId) throw new UserError("회사 소속이 바뀌었습니다. 새로고침한 뒤 다시 시도하세요.");
          const result = await plan(tx, user.id, companyId, req, today);
          if (!result.ok) throw new UserError(result.error);
          return tx.leaveUsage.create({
            data: {
              userId: user.id,
              companyId,
              startDate: fromDateOnly(req.startDate),
              endDate: fromDateOnly(req.endDate),
              unit: req.unit,
              days: result.days,
            },
          });
        },
        { isolationLevel: "Serializable" },
      );
      revalidatePath("/", "layout");
      return { id: row.id, days: row.days };
    } catch (e) {
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2034")
        throw new UserError("다른 창에서 연차를 동시에 바꾸고 있습니다. 잠시 후 다시 시도하세요.");
      throw e;
    }
  });
}

/** 본인 연차 취소 (아직 지나지 않은 것만). 줄은 남기고 CANCELED로 바꿔 차감을 되돌린다 */
export async function cancelLeave(id: string) {
  return run(async () => {
    const user = await requireUser();
    const usage = await db.leaveUsage.findUnique({ where: { id: z.string().parse(id) } });
    if (!usage) throw new UserError("연차를 찾을 수 없습니다.");
    if (usage.userId !== user.id) throw new ForbiddenError("본인 연차만 취소할 수 있습니다.");
    // 떠난 회사(또는 접어 둔 개인 기록)의 연차는 지난 기록이므로 바꿀 수 없다
    const companyId = user.companyId;
    if (usage.companyId !== companyId || usage.archivedAt) throw new ForbiddenError("지금 쓰는 연차 기록만 취소할 수 있습니다.");
    if (!canCancelLeave({ startDate: toDateOnly(usage.startDate), status: usage.status }, appToday()))
      throw new UserError(usage.status === "CANCELED" ? "이미 취소한 연차입니다." : "이미 지난 연차는 취소할 수 없습니다.");
    await db.$transaction(
      async (tx) => {
        // 확인 뒤 다른 요청이 먼저 취소했으면 아무것도 바꾸지 않는다
        const { count } = await tx.leaveUsage.updateMany({
          where: { id: usage.id, userId: user.id, companyId, archivedAt: null, status: "USED" },
          data: { status: "CANCELED", canceledAt: new Date() },
        });
        if (count === 0) throw new UserError("이미 취소한 연차입니다.");
        // 이 연차와 같은 날을 덮던 내 다른 연차는 그날을 이 연차에 넘겨 차감하지 않았으므로 다시 센다
        await recountLeaveDays(tx, companyId, toDateOnly(usage.startDate), toDateOnly(usage.endDate), user.id);
      },
      { isolationLevel: "Serializable" },
    );
    revalidatePath("/", "layout");
  });
}
