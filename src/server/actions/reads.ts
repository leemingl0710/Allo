"use server";

/** 클라이언트 폼에서 필요한 읽기 전용 조회 (모두 권한 검사) */
import { requireUser } from "@/auth";
import { db } from "@/lib/db";
import { requireItemAccess, requireProject } from "@/lib/authz";

export async function getProjectMembersForForm(projectId: string) {
  const user = await requireUser();
  await requireProject(user.id, projectId, "view");
  const rows = await db.projectMember.findMany({
    where: { projectId },
    select: { user: { select: { id: true, name: true } } },
    orderBy: { joinedAt: "asc" },
  });
  return rows.map((r) => r.user);
}

/** 일정 창을 열 때: 목록에 싣지 않은 설명. 일정이 없어졌으면 null */
export async function getEventDescription(eventId: string) {
  const user = await requireUser();
  const ev = await db.event.findUnique({ where: { id: eventId }, select: { description: true, projectId: true, ownerId: true } });
  if (!ev) return null;
  await requireItemAccess(user.id, ev, "view");
  return ev.description;
}

export async function getEventMemos(eventId: string) {
  const user = await requireUser();
  const ev = await db.event.findUnique({ where: { id: eventId }, select: { projectId: true, ownerId: true } });
  if (!ev) return [];
  await requireItemAccess(user.id, ev, "view");
  return db.memo.findMany({
    where: { eventId },
    select: { id: true, title: true, kind: true, updatedAt: true },
    orderBy: { updatedAt: "desc" },
  });
}
