"use server";

import { requireUser } from "@/auth";
import { db } from "@/lib/db";
import { requireItemAccess, requireProject } from "@/lib/authz";
import { todoSchema } from "@/lib/validators";
import { run, UserError } from "../action-utils";
import { revalidateTodos } from "../revalidate";

async function loadEditable(userId: string, id: string) {
  const t = await db.todo.findUnique({ where: { id } });
  if (!t) throw new UserError("할 일을 찾을 수 없습니다.");
  await requireItemAccess(userId, { projectId: t.projectId, ownerId: t.createdById }, "editContent");
  return t;
}

async function validateLinks(userId: string, d: { projectId: string | null; eventId: string | null; assigneeId: string | null }) {
  if (d.projectId) await requireProject(userId, d.projectId, "editContent");
  if (d.eventId) {
    const ev = await db.event.findUnique({ where: { id: d.eventId }, select: { projectId: true, ownerId: true } });
    if (!ev || ev.projectId !== d.projectId) throw new UserError("연결한 일정이 같은 프로젝트에 있어야 합니다.");
    if (!ev.projectId && ev.ownerId !== userId) throw new UserError("연결할 수 없는 일정입니다.");
  }
  if (d.assigneeId) {
    if (!d.projectId) throw new UserError("개인 할 일에는 담당자를 지정할 수 없습니다.");
    const m = await db.projectMember.findUnique({
      where: { projectId_userId: { projectId: d.projectId, userId: d.assigneeId } },
    });
    if (!m) throw new UserError("담당자는 프로젝트 멤버여야 합니다.");
  }
}

export async function createTodo(input: unknown) {
  return run(async () => {
    const user = await requireUser();
    const data = todoSchema.parse(input);
    await validateLinks(user.id, data);
    const max = await db.todo.aggregate({ _max: { order: true }, where: { projectId: data.projectId } });
    await db.todo.create({ data: { ...data, createdById: user.id, order: (max._max.order ?? 0) + 1 } });
    revalidateTodos([data.projectId]);
  });
}

export async function updateTodo(id: string, input: unknown) {
  return run(async () => {
    const user = await requireUser();
    const t = await loadEditable(user.id, id);
    const data = todoSchema.parse(input);
    if (data.projectId !== t.projectId && !data.projectId && t.createdById !== user.id)
      throw new UserError("다른 사람의 할 일을 개인 할 일로 옮길 수 없습니다.");
    await validateLinks(user.id, data);
    // 권한은 읽어 둔 프로젝트와 작성자로 확인했으므로, 그사이 바뀌었으면 저장하지 않는다
    const { count } = await db.todo.updateMany({
      where: { id, projectId: t.projectId, createdById: t.createdById },
      // 넘겨받은 표시는 떠난 멤버가 있던 프로젝트에서만 뜻이 있으므로 다른 곳으로 옮기면 지운다
      data: data.projectId === t.projectId ? data : { ...data, handedOver: false },
    });
    if (count === 0) throw new UserError("할 일이 그사이 변경되었습니다. 새로고침한 뒤 다시 시도하세요.");
    revalidateTodos([t.projectId, data.projectId]);
  });
}

export async function toggleTodo(id: string, done: boolean) {
  return run(async () => {
    const user = await requireUser();
    const t = await loadEditable(user.id, id);
    await db.todo.update({ where: { id }, data: { done, doneAt: done ? new Date() : null } });
    revalidateTodos([t.projectId]);
  });
}

export async function deleteTodo(id: string) {
  return run(async () => {
    const user = await requireUser();
    const t = await loadEditable(user.id, id);
    await db.todo.delete({ where: { id } });
    revalidateTodos([t.projectId]);
  });
}
