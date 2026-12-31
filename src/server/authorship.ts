import "server-only";
import type { Prisma } from "@prisma/client";

/**
 * 이 사람이 만든 프로젝트 자료(일정 · 할 일 · 메모)의 작성자를 그 프로젝트 소유자로 옮긴다. 개인 자료는 그대로 둔다.
 * 프로젝트를 떠나거나 탈퇴할 때 부른다: 작성자가 탈퇴하면 그 사람이 만든 자료도 함께 지워지기 때문이다.
 * 지금 멤버인지와 상관없이 작성자로만 찾으므로, 예전에 나간 프로젝트의 자료도 옮겨진다.
 * 일정과 메모는 수정 시각을 그대로 둔다 (최근 수정 순서가 바뀌지 않게).
 * 할 일에는 넘겨받은 것임을 표시한다 (마감 알림을 새 작성자 한 명이 아니라 멤버 전체에게 보내게).
 */
export async function handOverProjectItems(tx: Prisma.TransactionClient, userId: string, projectId?: string) {
  // 마감 알림 작업은 고친 할 일만 다시 보므로, 받을 사람이 바뀌는 남은 할 일은 고친 것으로 표시한다
  await tx.todo.updateMany({
    where: { createdById: userId, projectId: projectId ?? { not: null }, done: false, dueDate: { not: null } },
    data: { updatedAt: new Date() },
  });
  const only = projectId ?? null;
  await tx.$executeRaw`UPDATE "Event" i SET "ownerId" = p."ownerId" FROM "Project" p
    WHERE i."projectId" = p."id" AND i."ownerId" = ${userId} AND p."ownerId" <> ${userId} AND (${only}::text IS NULL OR p."id" = ${only})`;
  await tx.$executeRaw`UPDATE "Memo" i SET "ownerId" = p."ownerId" FROM "Project" p
    WHERE i."projectId" = p."id" AND i."ownerId" = ${userId} AND p."ownerId" <> ${userId} AND (${only}::text IS NULL OR p."id" = ${only})`;
  await tx.$executeRaw`UPDATE "Todo" i SET "createdById" = p."ownerId", "handedOver" = true FROM "Project" p
    WHERE i."projectId" = p."id" AND i."createdById" = ${userId} AND p."ownerId" <> ${userId} AND (${only}::text IS NULL OR p."id" = ${only})`;
}
