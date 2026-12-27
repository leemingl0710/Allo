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

/** 회사 구성원이 아니면 UserError 대신 ForbiddenError. 소속 회사 id를 돌려준다 */
export async function requireCompanyMember(userId: string) {
  const u = await db.user.findUnique({ where: { id: userId }, select: { companyId: true, isCompanyAdmin: true } });
  if (!u?.companyId) throw new ForbiddenError("회사에 속한 사용자만 쓸 수 있습니다.");
  return { companyId: u.companyId, isAdmin: u.isCompanyAdmin };
}

/** 소속 회사의 관리자가 아니면 ForbiddenError. 그 회사 id를 돌려준다 (다른 회사 데이터는 이 id로 걸러 낸다) */
export async function requireCompanyAdmin(userId: string) {
  const u = await db.user.findUnique({ where: { id: userId }, select: { companyId: true, isCompanyAdmin: true } });
  if (!u?.companyId || !u.isCompanyAdmin) throw new ForbiddenError("회사 관리자만 할 수 있습니다.");
  return u.companyId;
}

/** 같은 회사 구성원인지 확인하고 그 사람을 돌려준다 */
export async function requireSameCompanyMember(companyId: string, userId: string) {
  const u = await db.user.findUnique({ where: { id: userId }, select: { id: true, name: true, companyId: true, isCompanyAdmin: true } });
  if (!u || u.companyId !== companyId) throw new ForbiddenError("같은 회사 구성원이 아닙니다.");
  return u;
}
