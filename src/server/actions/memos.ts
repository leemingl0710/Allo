"use server";

import { requireUser } from "@/auth";
import { db } from "@/lib/db";
import { ForbiddenError, requireItemAccess, requireProject } from "@/lib/authz";
import { memoSchema } from "@/lib/validators";
import { toMemoDTOs } from "@/server/dto";
import { run, UserError } from "../action-utils";
import { revalidateMemos } from "../revalidate";

const editableInclude = {
  project: { select: { id: true, name: true, color: true } },
  event: { select: { id: true, title: true } },
  owner: { select: { id: true, name: true } },
} as const;

async function loadEditable(userId: string, id: string) {
  const memo = await db.memo.findUnique({ where: { id }, include: editableInclude });
  if (!memo) throw new UserError("메모를 찾을 수 없습니다.");
  const role = await requireItemAccess(userId, memo, "editContent");
  return { memo, role };
}

/** 임시저장을 열 때 사용. 메모가 없어졌거나 수정 권한이 없으면 null을 돌려준다. */
export async function getEditableMemo(id: string) {
  return run(async () => {
    const user = await requireUser();
    try {
      const { memo, role } = await loadEditable(user.id, id);
      return toMemoDTOs([memo], user.id, new Map(memo.projectId && role ? [[memo.projectId, role]] : []))[0];
    } catch (e) {
      if (e instanceof UserError || e instanceof ForbiddenError) return null;
      throw e;
    }
  });
}

/** 일정에 연결하면 프로젝트는 일정의 프로젝트를 따른다 */
async function resolveLinks(userId: string, d: { projectId: string | null; eventId: string | null }) {
  let projectId = d.projectId;
  if (d.eventId) {
    const ev = await db.event.findUnique({ where: { id: d.eventId }, select: { projectId: true, ownerId: true } });
    if (!ev) throw new UserError("연결할 일정을 찾을 수 없습니다.");
    await requireItemAccess(userId, ev, "editContent");
    projectId = ev.projectId;
  }
  if (projectId) await requireProject(userId, projectId, "editContent");
  return { projectId, eventId: d.eventId };
}

export async function createMemo(input: unknown) {
  return run(async () => {
    const user = await requireUser();
    const data = memoSchema.parse(input);
    const links = await resolveLinks(user.id, data);
    const m = await db.memo.create({ data: { ...data, ...links, ownerId: user.id } });
    revalidateMemos([links.projectId]);
    return { id: m.id };
  });
}

export async function updateMemo(id: string, input: unknown) {
  return run(async () => {
    const user = await requireUser();
    const { memo: m } = await loadEditable(user.id, id);
    const data = memoSchema.parse(input);
    const links = await resolveLinks(user.id, data);
    if (!links.projectId && m.ownerId !== user.id) throw new UserError("다른 사람의 메모를 개인 메모로 옮길 수 없습니다.");
    await db.memo.update({ where: { id }, data: { ...data, ...links } });
    revalidateMemos([m.projectId, links.projectId]);
  });
}

export async function toggleMemoPin(id: string, pinned: boolean) {
  return run(async () => {
    const user = await requireUser();
    const { memo } = await loadEditable(user.id, id);
    await db.memo.update({ where: { id }, data: { pinned } });
    revalidateMemos([memo.projectId]);
  });
}

export async function deleteMemo(id: string) {
  return run(async () => {
    const user = await requireUser();
    const { memo } = await loadEditable(user.id, id);
    await db.memo.delete({ where: { id } });
    revalidateMemos([memo.projectId]);
  });
}
