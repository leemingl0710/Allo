import { PrismaClient } from "@prisma/client";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { startOfAppDay } from "@/lib/dates";
import { hashPassword } from "@/lib/password-hash";
import { currentPasswordRules } from "@/lib/rate-limit";

/**
 * 오전 9시 실행 뒤에 받을 사람이 바뀐 할 일도 그날 다시 알리는지 실제 DB에서 확인한다.
 * 알림 작업이 DB 전체를 보므로 TEST_DATABASE_URL을 직접 준 때만, 로컬 DB에서만 돈다.
 *   TEST_DATABASE_URL=postgresql://allo:allo@localhost:5433/<DB> npx vitest run tests/reminders.db.test.ts
 */
const url = process.env.TEST_DATABASE_URL;
if (url && !["localhost", "127.0.0.1"].includes(new URL(url).hostname)) throw new Error("TEST_DATABASE_URL은 로컬 DB만 쓸 수 있습니다.");

const login = vi.hoisted(() => ({ id: "" }));
vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("next/server", () => ({ after: () => {} }));
vi.mock("@/auth", async () => {
  const { db } = await import("@/lib/db");
  return { requireUser: () => db.user.findUniqueOrThrow({ where: { id: login.id } }), signOutByUser: async () => {} };
});

const P = "rdt_p";
const USERS = ["owner", "editor", "viewer", "gone", "guest"];

describe.skipIf(!url)("9시 이후 받을 사람이 바뀐 할 일 (DB)", () => {
  let db: PrismaClient;
  let members: typeof import("@/server/actions/members");
  let profile: typeof import("@/server/actions/profile");
  let saveTodoReminders: typeof import("@/lib/reminders").saveTodoReminders;
  const at = (hour: number) => new Date(startOfAppDay(new Date("2026-12-30T03:00:00Z")).getTime() + hour * 3_600_000);

  const clean = async () => {
    await db.user.deleteMany({ where: { id: { startsWith: "rdt_" } } });
    // after()를 돌리지 않아 비밀번호 확인 기록이 남는다. 되풀이해 돌려도 쌓이지 않게 여기서 지운다
    const keys = USERS.flatMap((n) => currentPasswordRules(`rdt_${n}`).map((r) => r.key));
    await db.rateLimitHit.deleteMany({ where: { key: { in: keys } } });
  };

  beforeAll(async () => {
    db = new PrismaClient({ datasourceUrl: url });
    (globalThis as unknown as { prisma?: PrismaClient }).prisma = db;
    vi.useFakeTimers({ now: at(9), toFake: ["Date"] });
    members = await import("@/server/actions/members");
    profile = await import("@/server/actions/profile");
    ({ saveTodoReminders } = await import("@/lib/reminders"));
  });
  afterAll(async () => {
    vi.useRealTimers();
    if (!db) return;
    await clean();
    await db.reminderRun.deleteMany();
    await db.$disconnect();
  });
  beforeEach(async () => {
    await clean();
    await db.reminderRun.deleteMany();
    const passwordHash = await hashPassword("pw");
    await db.user.createMany({
      data: USERS.map((n) => ({ id: `rdt_${n}`, email: `rdt_${n}@test.local`, name: n, passwordHash })),
    });
    await db.project.create({ data: { id: P, name: P, ownerId: "rdt_owner" } });
    await db.projectMember.createMany({
      data: [
        { projectId: P, userId: "rdt_owner", role: "OWNER" },
        { projectId: P, userId: "rdt_editor", role: "EDITOR" },
        { projectId: P, userId: "rdt_viewer", role: "VIEWER" },
      ],
    });
  });

  /** 어제 만든 오늘 마감 할 일. createdBy가 gone이면 만든 사람이 이미 나간 할 일이다 */
  const addTodo = (createdBy: string, assignee: string | null = null, projectId: string | null = P) =>
    db.todo.create({
      data: { id: "rdt_t", title: "t", projectId, createdById: `rdt_${createdBy}`, assigneeId: assignee && `rdt_${assignee}`, dueDate: at(0), updatedAt: at(-12) },
    });
  const runAt = async (hour: number) => {
    vi.setSystemTime(at(hour));
    await saveTodoReminders(at(hour));
    const rows = await db.notification.findMany({ where: { dedupKey: { startsWith: "todo:rdt_t:" } }, orderBy: { userId: "asc" } });
    return rows.map((r) => r.userId.slice(4));
  };
  const as = async (who: string, hour: number, action: () => Promise<{ ok: boolean }>) => {
    vi.setSystemTime(at(hour));
    login.id = `rdt_${who}`;
    expect(await action()).toMatchObject({ ok: true });
  };

  it("담당자가 탈퇴하면 만든 사람에게 알린다", async () => {
    await addTodo("owner", "editor");
    expect(await runAt(9)).toEqual(["editor"]);
    await as("editor", 9.8, () => profile.deleteAccount({ password: "pw", decisions: {} }));
    expect(await runAt(10)).toEqual(["owner"]); // 탈퇴한 사람의 알림은 함께 지워진다
    expect(await runAt(10.1)).toEqual(["owner"]);
  });

  it("초대를 수락한 멤버에게 알린다", async () => {
    await addTodo("gone");
    expect(await runAt(9)).toEqual(["editor", "owner"]);
    await db.projectInvite.create({ data: { id: "rdt_i", projectId: P, inviterId: "rdt_owner", inviteeId: "rdt_guest", role: "EDITOR" } });
    await as("guest", 9.8, () => members.respondInvite("rdt_i", true));
    expect(await runAt(10)).toEqual(["editor", "guest", "owner"]);
  });

  it("편집자가 된 멤버에게 알린다", async () => {
    await addTodo("gone");
    expect(await runAt(9)).toEqual(["editor", "owner"]);
    await as("owner", 9.8, () => members.changeMemberRole(P, "rdt_viewer", "EDITOR"));
    expect(await runAt(10)).toEqual(["editor", "owner", "viewer"]);
  });

  it("소유권을 넘겨받은 멤버에게 알린다", async () => {
    await addTodo("gone");
    expect(await runAt(9)).toEqual(["editor", "owner"]);
    await as("owner", 9.8, () => members.transferOwnership(P, "rdt_viewer"));
    expect(await runAt(10)).toEqual(["editor", "owner", "viewer"]);
  });

  it("탈퇴하며 소유권을 넘기면 새 소유자에게 알린다", async () => {
    await addTodo("gone");
    expect(await runAt(9)).toEqual(["editor", "owner"]);
    await as("owner", 9.8, () => profile.deleteAccount({ password: "pw", decisions: { [P]: "rdt_viewer" } }));
    expect(await runAt(10)).toEqual(["editor", "viewer"]);
  });

  it("만든 사람이 나가면 남은 멤버에게 알리고, 다시 들어와도 겹쳐 알리지 않는다", async () => {
    await addTodo("editor");
    expect(await runAt(9)).toEqual(["editor"]);
    await as("editor", 9.8, () => members.leaveProject(P));
    expect(await runAt(10)).toEqual(["editor", "owner"]);
    await db.projectInvite.create({ data: { id: "rdt_i", projectId: P, inviterId: "rdt_owner", inviteeId: "rdt_editor", role: "EDITOR" } });
    await as("editor", 10.8, () => members.respondInvite("rdt_i", true));
    expect(await runAt(11)).toEqual(["editor", "owner"]);
  });

  it("넘겨받은 팀 할 일은 보기 전용이 아닌 멤버 전체에게 알린다", async () => {
    await db.projectMember.create({ data: { projectId: P, userId: "rdt_guest", role: "EDITOR" } });
    await addTodo("guest");
    await as("owner", 8, () => members.removeMember(P, "rdt_guest"));
    expect(await db.todo.findUniqueOrThrow({ where: { id: "rdt_t" } })).toMatchObject({ createdById: "rdt_owner", handedOver: true });
    expect(await runAt(9)).toEqual(["editor", "owner"]);
  });

  it("넘겨받은 팀 할 일도 담당자가 멤버면 담당자에게만 알린다", async () => {
    await db.projectMember.create({ data: { projectId: P, userId: "rdt_guest", role: "EDITOR" } });
    await addTodo("guest", "editor");
    await as("guest", 8, () => members.leaveProject(P));
    expect(await runAt(9)).toEqual(["editor"]);
  });

  it("소유자가 만든 팀 할 일은 소유자에게만 알린다", async () => {
    await addTodo("owner");
    expect(await runAt(9)).toEqual(["owner"]);
  });

  it("개인 할 일은 본인에게만 알린다", async () => {
    await addTodo("editor", null, null);
    expect(await runAt(9)).toEqual(["editor"]);
  });

  it("9시 이후 편집자가 된 멤버에게 넘겨받은 할 일을 알린다", async () => {
    await db.projectMember.create({ data: { projectId: P, userId: "rdt_guest", role: "EDITOR" } });
    await addTodo("guest");
    await as("guest", 8, () => members.leaveProject(P));
    expect(await runAt(9)).toEqual(["editor", "owner"]);
    await as("owner", 9.8, () => members.changeMemberRole(P, "rdt_viewer", "EDITOR"));
    expect(await runAt(10)).toEqual(["editor", "owner", "viewer"]);
  });

  it("받을 사람이 그대로인 할 일은 고친 것으로 표시하지 않는다", async () => {
    await addTodo("owner");
    await as("owner", 9.8, () => members.changeMemberRole(P, "rdt_viewer", "EDITOR"));
    expect((await db.todo.findUniqueOrThrow({ where: { id: "rdt_t" } })).updatedAt).toEqual(at(-12));
  });
});
