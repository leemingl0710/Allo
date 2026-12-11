import "server-only";
import type { getMemos } from "./queries";
import type { MemoDTO } from "@/components/memo/memo-board";
import type { Role } from "@/lib/permissions";

type MemoRow = Awaited<ReturnType<typeof getMemos>>[number];

export function toMemoDTOs(rows: MemoRow[], userId: string, roles: Map<string, Role>): MemoDTO[] {
  return rows.map((m) => ({
    id: m.id,
    title: m.title,
    content: m.content,
    kind: m.kind,
    pinned: m.pinned,
    updatedAt: m.updatedAt.toISOString(),
    projectId: m.projectId,
    eventId: m.eventId,
    canEdit: m.projectId ? (roles.get(m.projectId) ?? "VIEWER") !== "VIEWER" : m.ownerId === userId,
    project: m.project,
    event: m.event,
    owner: m.owner,
  }));
}
