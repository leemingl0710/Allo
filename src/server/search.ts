import "server-only";
import { db } from "@/lib/db";
import { accessibleProjectIds } from "@/lib/authz";

const LIMIT = 20;

/** 프로젝트·일정·Todo·메모 통합 검색. 접근 가능한 범위로 제한된다. */
export async function searchAll(userId: string, rawQuery: string) {
  const q = rawQuery.trim();
  if (!q) return { projects: [], events: [], todos: [], memos: [] };
  const projectIds = await accessibleProjectIds(userId);
  const like = { contains: q, mode: "insensitive" as const };
  const project = { select: { id: true, name: true, color: true } };

  const [projects, events, todos, memos] = await Promise.all([
    db.project.findMany({
      where: { id: { in: projectIds }, OR: [{ name: like }, { description: like }] },
      select: { id: true, name: true, color: true, description: true },
      take: LIMIT,
    }),
    db.event.findMany({
      where: {
        AND: [
          { OR: [{ projectId: null, ownerId: userId }, { projectId: { in: projectIds } }] },
          { OR: [{ title: like }, { description: like }] },
        ],
      },
      include: { project },
      orderBy: { start: "desc" },
      take: LIMIT,
    }),
    db.todo.findMany({
      where: {
        AND: [{ OR: [{ projectId: null, createdById: userId }, { projectId: { in: projectIds } }] }, { title: like }],
      },
      include: { project },
      orderBy: { updatedAt: "desc" },
      take: LIMIT,
    }),
    db.memo.findMany({
      where: {
        AND: [
          { OR: [{ projectId: null, ownerId: userId }, { projectId: { in: projectIds } }] },
          { OR: [{ title: like }, { content: like }] },
        ],
      },
      include: { project },
      orderBy: [{ pinned: "desc" }, { updatedAt: "desc" }],
      take: LIMIT,
    }),
  ]);
  return { projects, events, todos, memos };
}
