/** 역할별 권한 규칙 (DB 의존 없음 — 단위 테스트 대상) */
export type Role = "OWNER" | "ADMIN" | "EDITOR" | "VIEWER";

export type ProjectAction =
  | "view"
  | "editContent" // 일정/Todo/메모 추가·수정·삭제
  | "manageMembers" // 초대, 역할 변경, 삭제
  | "editProject" // 이름/설명/색상 수정
  | "deleteProject";

const RANK: Record<Role, number> = { VIEWER: 0, EDITOR: 1, ADMIN: 2, OWNER: 3 };

const MIN_ROLE: Record<ProjectAction, Role> = {
  view: "VIEWER",
  editContent: "EDITOR",
  manageMembers: "ADMIN",
  editProject: "ADMIN",
  deleteProject: "OWNER",
};

export function can(role: Role | null | undefined, action: ProjectAction): boolean {
  if (!role) return false;
  return RANK[role] >= RANK[MIN_ROLE[action]];
}

/**
 * actor가 target 멤버의 역할을 newRole로 바꾸거나(newRole 지정) 내보낼 수(newRole 없음) 있는지.
 * - OWNER는 누구든 관리 가능 (자기 자신 제외)
 * - ADMIN은 OWNER/다른 ADMIN을 건드릴 수 없고, ADMIN으로 승격시킬 수도 없음
 * - OWNER 역할은 이 경로로 부여할 수 없음 (소유권 이전은 별도)
 */
export function canManageMember(actor: Role, target: Role, newRole?: Role): boolean {
  if (!can(actor, "manageMembers")) return false;
  if (newRole === "OWNER") return false;
  if (target === "OWNER") return false;
  if (actor === "OWNER") return true;
  // actor === ADMIN
  if (target === "ADMIN") return false;
  if (newRole === "ADMIN") return false;
  return true;
}

export const ROLE_LABEL: Record<Role, string> = {
  OWNER: "소유자",
  ADMIN: "관리자",
  EDITOR: "편집자",
  VIEWER: "뷰어",
};
