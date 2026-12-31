"use server";

import { requireUser } from "@/auth";
import { db } from "@/lib/db";
import { ForbiddenError, requireItemAccess, requireProject } from "@/lib/authz";
import { memoPageSchema, memoSchema } from "@/lib/validators";
import { toMemoDTO, toMemoPage } from "@/server/dto";
import { getMemoPage } from "@/server/queries";
import { run, UserError } from "../action-utils";
import { revalidateMemos } from "../revalidate";

const memoInclude = {
  project: { select: { id: true, name: true, color: true } },
  event: { select: { id: true, title: true } },
  owner: { select: { id: true, name: true } },
} as const;

async function loadMemo(userId: string, id: string, action: "view" | "editContent") {
  const memo = await db.memo.findUnique({ where: { id }, include: memoInclude });
  if (!memo) throw new UserError("메모를 찾을 수 없습니다.");
  const role = await requireItemAccess(userId, memo, action);
  return { memo, role };
}
const loadEditable = (userId: string, id: string) => loadMemo(userId, id, "editContent");

/** 메모가 없어졌거나 action 권한이 없으면 null */
function findMemo(id: string, action: "view" | "editContent") {
  return run(async () => {
    const user = await requireUser();
    try {
      const { memo, role } = await loadMemo(user.id, id, action);
      return toMemoDTO(memo, user.id, role);
    } catch (e) {
      if (e instanceof UserError || e instanceof ForbiddenError) return null;
      throw e;
    }
  });
}

/** 목록에서 메모를 열 때 사용 (본문 전체). 볼 권한만 있어도 된다. 없거나 볼 수 없으면 null을 돌려준다. */
export async function getMemo(id: string) {
  return findMemo(id, "view");
}

/** 임시저장을 열 때 사용. 메모가 없어졌거나 수정 권한이 없으면 null을 돌려준다. */
export async function getEditableMemo(id: string) {
  return findMemo(id, "editContent");
}

/** 메모 목록 '더 보기': 커서 다음 메모 */
export async function loadMoreMemos(input: unknown) {
  return run(async () => {
    const user = await requireUser();
    const { filter, cursor, take } = memoPageSchema.parse(input);
    const [page, roles] = await Promise.all([
      getMemoPage(user.id, filter, { cursor, take }),
      db.projectMember.findMany({ where: { userId: user.id }, select: { projectId: true, role: true } }),
    ]);
    return toMemoPage(page, user.id, new Map(roles.map((r) => [r.projectId, r.role])));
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
    // 권한은 읽어 둔 프로젝트와 작성자로 확인했으므로, 그사이 바뀌었으면 저장하지 않는다
    const { count } = await db.memo.updateMany({ where: { id, projectId: m.projectId, ownerId: m.ownerId }, data: { ...data, ...links } });
    if (count === 0) throw new UserError("메모가 그사이 변경되었습니다. 새로고침한 뒤 다시 시도하세요.");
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
