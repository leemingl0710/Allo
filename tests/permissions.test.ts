import { describe, expect, it } from "vitest";
import { can, canManageMember, type ProjectAction, type Role } from "@/lib/permissions";

const matrix: Record<Role, Record<ProjectAction, boolean>> = {
  OWNER: { view: true, editContent: true, manageMembers: true, editProject: true, deleteProject: true },
  ADMIN: { view: true, editContent: true, manageMembers: true, editProject: true, deleteProject: false },
  EDITOR: { view: true, editContent: true, manageMembers: false, editProject: false, deleteProject: false },
  VIEWER: { view: true, editContent: false, manageMembers: false, editProject: false, deleteProject: false },
};

describe("permissions", () => {
  for (const [role, actions] of Object.entries(matrix))
    for (const [action, expected] of Object.entries(actions))
      it(`${role} ${action} => ${expected}`, () => expect(can(role as Role, action as ProjectAction)).toBe(expected));

  it("비멤버는 아무것도 못함", () => expect(can(null, "view")).toBe(false));

  it("멤버 관리 규칙", () => {
    expect(canManageMember("OWNER", "ADMIN", "VIEWER")).toBe(true);
    expect(canManageMember("OWNER", "EDITOR", "ADMIN")).toBe(true);
    expect(canManageMember("OWNER", "EDITOR", "OWNER")).toBe(false);
    expect(canManageMember("ADMIN", "OWNER")).toBe(false);
    expect(canManageMember("ADMIN", "ADMIN")).toBe(false);
    expect(canManageMember("ADMIN", "EDITOR", "VIEWER")).toBe(true);
    expect(canManageMember("ADMIN", "VIEWER", "ADMIN")).toBe(false);
    expect(canManageMember("ADMIN", "VIEWER")).toBe(true);
    expect(canManageMember("EDITOR", "VIEWER")).toBe(false);
  });
});
