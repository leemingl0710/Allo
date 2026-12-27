import "server-only";
import { db } from "@/lib/db";
import { can, type ProjectAction, type Role } from "@/lib/permissions";

export class ForbiddenError extends Error {
  constructor(message = "권한이 없습니다.") {
    super(message);
  }
}

export async function getRole(userId: string, projectId: string): Promise<Role | null> {
  const m = await db.projectMember.findUnique({
    where: { projectId_userId: { projectId, userId } },
    select: { role: true },
  });
  return m?.role ?? null;
}

/** 권한이 없으면 ForbiddenError. 역할을 반환. */
export async function requireProject(userId: string, projectId: string, action: ProjectAction) {
  const role = await getRole(userId, projectId);
  if (!can(role, action)) throw new ForbiddenError();
  return role as Role;
}

export async function accessibleProjectIds(userId: string): Promise<string[]> {
  const rows = await db.projectMember.findMany({ where: { userId }, select: { projectId: true } });
  return rows.map((r) => r.projectId);
}

/** 개인 데이터(projectId null) 또는 프로젝트 데이터에 대한 접근 검사 */
export async function requireItemAccess(
  userId: string,
  item: { projectId: string | null; ownerId: string },
  action: "view" | "editContent",
) {
  if (item.projectId) return requireProject(userId, item.projectId, action);
  if (item.ownerId !== userId) throw new ForbiddenError();
  return null;
}

/** Prisma where 조건: 본인 개인 데이터 + 접근 가능한 프로젝트 데이터 */
export async function visibleScope(userId: string, ownerField: "ownerId" | "createdById" = "ownerId") {
  const projectIds = await accessibleProjectIds(userId);
  return {
    projectIds,
    where: {
      OR: [{ projectId: null, [ownerField]: userId }, { projectId: { in: projectIds } }],
    },
  };
}

/** 회사 관리자(연차 기준 · 회사 공유일 · 입사일 관리)가 아니면 ForbiddenError */
export async function requireCompanyAdmin(userId: string) {
  const u = await db.user.findUnique({ where: { id: userId }, select: { isCompanyAdmin: true } });
  if (!u?.isCompanyAdmin) throw new ForbiddenError("회사 관리자만 할 수 있습니다.");
}
