"use server";

import { revalidatePath } from "next/cache";
import { requireUser } from "@/auth";
import { db } from "@/lib/db";
import { requireItemAccess, requireProject } from "@/lib/authz";
import { memoSchema } from "@/lib/validators";
import { toMemoDTOs } from "@/server/dto";
import { run, UserError } from "../action-utils";

async function loadEditable(userId: string, id: string) {
  const m = await db.memo.findUnique({ where: { id } });
  if (!m) throw new UserError("메모를 찾을 수 없습니다.");
  await requireItemAccess(userId, m, "editContent");
  return m;
}

export async function getEditableMemo(id: string) {
  return run(async () => {
    const user = await requireUser();
    const memo = await db.memo.findUnique({
      where: { id },
      include: {
        project: { select: { id: true, name: true, color: true } },
        event: { select: { id: true, title: true } },
        owner: { select: { id: true, name: true } },
      },
    });
    if (!memo) throw new UserError("메모를 찾을 수 없습니다.");
    const role = await requireItemAccess(user.id, memo, "editContent");
    return toMemoDTOs([memo], user.id, new Map(memo.projectId && role ? [[memo.projectId, role]] : []))[0];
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
    revalidatePath("/", "layout");
    return { id: m.id };
  });
}

export async function updateMemo(id: string, input: unknown) {
  return run(async () => {
    const user = await requireUser();
    const m = await loadEditable(user.id, id);
    const data = memoSchema.parse(input);
    const links = await resolveLinks(user.id, data);
    if (!links.projectId && m.ownerId !== user.id) throw new UserError("다른 사람의 메모를 개인 메모로 옮길 수 없습니다.");
    await db.memo.update({ where: { id }, data: { ...data, ...links } });
    revalidatePath("/", "layout");
  });
}

export async function toggleMemoPin(id: string, pinned: boolean) {
  return run(async () => {
    const user = await requireUser();
    await loadEditable(user.id, id);
    await db.memo.update({ where: { id }, data: { pinned } });
    revalidatePath("/", "layout");
  });
}

export async function deleteMemo(id: string) {
  return run(async () => {
    const user = await requireUser();
    await loadEditable(user.id, id);
    await db.memo.delete({ where: { id } });
    revalidatePath("/", "layout");
  });
}
