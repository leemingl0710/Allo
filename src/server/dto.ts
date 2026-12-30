import "server-only";
import type { getMemoPage } from "./queries";
import type { MemoDTO, MemoListItem, MemoPage } from "@/components/memo/memo-board";
import { previewText } from "@/lib/memo-list";
import { can, type Role } from "@/lib/permissions";

type MemoPageRows = Awaited<ReturnType<typeof getMemoPage>>;

/** 목록용: 본문은 카드에 보일 앞부분만 보낸다. 전체는 메모를 열 때 읽는다 (getMemo). */
export function toMemoPage({ rows, next }: MemoPageRows, userId: string, roles: Map<string, Role>): MemoPage {
  return {
    next,
    memos: rows.map(
      (m): MemoListItem => ({
        id: m.id,
        title: m.title,
        preview: previewText(m.content),
        kind: m.kind,
        pinned: m.pinned,
        updatedAt: m.updatedAt.toISOString(),
        canEdit: m.projectId ? can(roles.get(m.projectId), "editContent") : m.ownerId === userId,
        project: m.project,
        event: m.event,
      }),
    ),
  };
}

type MemoRow = Omit<MemoDTO, "updatedAt" | "canEdit"> & { updatedAt: Date; ownerId: string };

/** 메모 창용: 본문 전체. role은 프로젝트 메모일 때 그 프로젝트에서의 역할 */
export function toMemoDTO(m: MemoRow, userId: string, role: Role | null): MemoDTO {
  return {
    id: m.id,
    title: m.title,
    content: m.content,
    kind: m.kind,
    pinned: m.pinned,
    updatedAt: m.updatedAt.toISOString(),
    projectId: m.projectId,
    eventId: m.eventId,
    canEdit: m.projectId ? can(role, "editContent") : m.ownerId === userId,
    project: m.project,
    event: m.event,
    owner: m.owner,
  };
}
