import { readFileSync } from "node:fs";
import { PrismaClient, type Role } from "@prisma/client";
import { hashPassword } from "@/lib/password-hash";
import { INVITE_LIMITS, inviteRules } from "@/lib/rate-limit";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * 멤버가 나가거나 내보내지거나 탈퇴해도 팀 자료가 남는지 실제 DB에서 확인한다.
 * 데이터를 쓰므로 TEST_DATABASE_URL을 직접 준 때만, 로컬 DB에서만 돈다.
 *   TEST_DATABASE_URL=postgresql://allo:allo@localhost:5433/<DB> npx vitest run tests/members.db.test.ts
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

const P = "mdt_p";

describe.skipIf(!url)("프로젝트 멤버 (DB)", () => {
  let db: PrismaClient;
  let members: typeof import("@/server/actions/members");
  let profile: typeof import("@/server/actions/profile");
  let passwordHash: string;
  const clean = async () => {
    await db.user.deleteMany({ where: { id: { startsWith: "mdt_" } } });
    await db.rateLimitHit.deleteMany({ where: { key: { in: ["mdt_owner", "mdt_admin"].map((id) => inviteRules(id)[0].key) } } });
  };

  beforeAll(async () => {
    db = new PrismaClient({ datasourceUrl: url });
    (globalThis as unknown as { prisma?: PrismaClient }).prisma = db;
    members = await import("@/server/actions/members");
    profile = await import("@/server/actions/profile");
    passwordHash = await hashPassword("pw");
  });
  afterAll(async () => {
    if (!db) return;
    await clean();
    await db.$disconnect();
  });
  beforeEach(async () => {
    await clean();
    await db.user.createMany({ data: ["owner", "admin", "editor", "guest"].map((n) => ({ id: `mdt_${n}`, email: `mdt_${n}@test.local`, name: n, passwordHash })) });
    await db.project.create({ data: { id: P, name: P, ownerId: "mdt_owner" } });
    const roles: [string, Role][] = [["owner", "OWNER"], ["admin", "ADMIN"], ["editor", "EDITOR"]];
    await db.projectMember.createMany({ data: roles.map(([n, role]) => ({ projectId: P, userId: `mdt_${n}`, role })) });
  });

  const as = <T>(who: string, action: () => Promise<T>) => {
    login.id = `mdt_${who}`;
    return action();
  };
  const at = new Date("2026-12-01T00:00:00Z");
  /** 일정 · 할 일 · 메모를 하나씩 */
  const addItems = async (who: string, projectId: string | null = P) => {
    const by = `mdt_${who}`;
    await db.event.create({ data: { title: "e", start: at, end: at, projectId, ownerId: by, updatedAt: at } });
    await db.todo.create({ data: { title: "t", projectId, createdById: by } });
    await db.memo.create({ data: { title: "m", projectId, ownerId: by, updatedAt: at } });
  };
  const authors = async (projectId: string | null = P) => {
    const scope = projectId ? { projectId } : { projectId: null };
    const [e, t, m] = await Promise.all([
      db.event.findMany({ where: { ...scope, ownerId: { startsWith: "mdt_" } } }),
      db.todo.findMany({ where: { ...scope, createdById: { startsWith: "mdt_" } } }),
      db.memo.findMany({ where: { ...scope, ownerId: { startsWith: "mdt_" } } }),
    ]);
    return [e.map((x) => x.ownerId), t.map((x) => x.createdById), m.map((x) => x.ownerId)].map((ids) => ids.map((id) => id.slice(4)));
  };
  /** 넘겨받은 것으로 표시된 할 일의 작성자 */
  const handedOver = async () => {
    const todos = await db.todo.findMany({ where: { handedOver: true, createdById: { startsWith: "mdt_" } } });
    return todos.map((t) => [t.projectId, t.createdById.slice(4)]);
  };
  const each = (...names: string[]) => [names, names, names];
  const withdraw = (who: string, decisions: Record<string, string> = {}) => as(who, () => profile.deleteAccount({ password: "pw", decisions }));

  it("나가면 만든 자료가 프로젝트 소유자에게 넘어가고, 개인 자료는 그대로다", async () => {
    await addItems("editor");
    await addItems("editor", null);
    await addItems("owner");
    expect(await as("editor", () => members.leaveProject(P))).toMatchObject({ ok: true });
    expect(await authors()).toEqual(each("owner", "owner"));
    expect(await authors(null)).toEqual(each("editor"));
    // 떠난 사람의 팀 할 일만 표시하고, 소유자가 만든 것과 개인 할 일은 표시하지 않는다
    expect(await handedOver()).toEqual([[P, "owner"]]);
    // 최근 수정 순서가 바뀌지 않게 수정 시각은 그대로 둔다
    expect((await db.memo.findFirstOrThrow({ where: { projectId: P } })).updatedAt).toEqual(at);
    expect((await db.event.findFirstOrThrow({ where: { projectId: P } })).updatedAt).toEqual(at);
  });

  it("작성자가 바뀌는 동안 개인 자료로 옮기면 저장하지 않는다", async () => {
    const [events, todos, memos, { handOverProjectItems }] = await Promise.all([
      import("@/server/actions/events"), import("@/server/actions/todos"), import("@/server/actions/memos"), import("@/server/authorship"),
    ]);
    await addItems("editor");
    const [e, t, m] = await Promise.all([db.event, db.todo, db.memo].map((table) => (table as typeof db.event).findFirstOrThrow({ where: { projectId: P } })));
    // 작성자를 옮기는 트랜잭션이 끝나기 전에 저장을 시작시켜, 저장이 옛 작성자를 읽은 뒤 기다리게 한다
    let saving: Promise<{ ok: boolean }[]> = Promise.resolve([]);
    await db.$transaction(async (tx) => {
      await handOverProjectItems(tx, "mdt_editor", P);
      saving = Promise.all([
        as("editor", () => events.updateEvent(e.id, { title: "e", start: at.toISOString(), end: at.toISOString(), projectId: null })),
        as("editor", () => todos.updateTodo(t.id, { title: "t", projectId: null })),
        as("editor", () => memos.updateMemo(m.id, { title: "m", projectId: null })),
      ]);
      await new Promise((r) => setTimeout(r, 500));
    });
    expect((await saving).map((r) => r.ok)).toEqual([false, false, false]);
    expect(await authors()).toEqual(each("owner"));
  });

  it("내보낸 사람이 탈퇴해도 팀 자료가 남는다", async () => {
    await addItems("editor");
    await addItems("admin");
    expect(await as("owner", () => members.removeMember(P, "mdt_editor"))).toMatchObject({ ok: true });
    expect((await authors()).map((a) => a.sort())).toEqual(each("admin", "owner"));
    expect(await handedOver()).toEqual([[P, "owner"]]);
    expect(await withdraw("editor")).toMatchObject({ ok: true });
    expect((await authors()).map((a) => a.sort())).toEqual(each("admin", "owner"));
  });

  it("탈퇴하면 멤버가 아닌 프로젝트에 남긴 자료도 넘기고, 개인 자료는 지운다", async () => {
    await addItems("guest"); // 멤버십 없이 작성자로만 남은 자료
    await addItems("guest", null);
    await addItems("editor");
    expect(await withdraw("guest")).toMatchObject({ ok: true });
    expect(await withdraw("editor")).toMatchObject({ ok: true });
    expect(await authors()).toEqual(each("owner", "owner"));
    expect(await handedOver()).toEqual([[P, "owner"], [P, "owner"]]);
    expect(await authors(null)).toEqual(each());
  });

  it("소유자가 프로젝트를 넘기고 탈퇴하면 새 소유자가 자료를 이어받는다", async () => {
    await addItems("owner");
    expect(await withdraw("owner")).toMatchObject({ ok: false }); // 처리 방법을 고르지 않음
    expect(await withdraw("owner", { [P]: "mdt_editor" })).toMatchObject({ ok: true });
    expect(await authors()).toEqual(each("editor"));
    expect(await handedOver()).toEqual([[P, "editor"]]);
    expect(await db.projectMember.findUniqueOrThrow({ where: { projectId_userId: { projectId: P, userId: "mdt_editor" } } })).toMatchObject({ role: "OWNER" });
  });

  it("역할 변경 · 내보내기 · 나가기와 소유권 이전이 겹쳐도 소유자는 한 명이다", async () => {
    const cases: [string, () => Promise<{ ok: boolean }>][][] = [
      [
        ["owner", () => members.transferOwnership(P, "mdt_admin")],
        ["owner", () => members.transferOwnership(P, "mdt_editor")],
      ],
      [
        ["owner", () => members.transferOwnership(P, "mdt_admin")],
        ["owner", () => members.changeMemberRole(P, "mdt_admin", "VIEWER")],
      ],
      [
        ["owner", () => members.transferOwnership(P, "mdt_editor")],
        ["admin", () => members.removeMember(P, "mdt_editor")],
        ["editor", () => members.leaveProject(P)],
      ],
    ];
    for (let i = 0; i < 30; i++) {
      await db.project.update({ where: { id: P }, data: { ownerId: "mdt_owner" } });
      const roles: [string, Role][] = [["owner", "OWNER"], ["admin", "ADMIN"], ["editor", "EDITOR"]];
      for (const [n, role] of roles)
        await db.projectMember.upsert({
          where: { projectId_userId: { projectId: P, userId: `mdt_${n}` } },
          create: { projectId: P, userId: `mdt_${n}`, role },
          update: { role },
        });
      const results = await Promise.all(cases[i % cases.length].map(([who, action]) => as(who, action)));
      expect(results.some((r) => r.ok)).toBe(true);
      const { ownerId } = await db.project.findUniqueOrThrow({ where: { id: P } });
      const owners = await db.projectMember.findMany({ where: { projectId: P, role: "OWNER" } });
      expect(owners.map((o) => o.userId)).toEqual([ownerId]);
    }
  });

  it("대기 중인 초대는 입력한 이메일만, 멤버를 관리할 수 있는 역할에게만 준다", async () => {
    const { getProjectMembers } = await import("@/server/queries");
    expect(await as("admin", () => members.inviteMember(P, { email: "MDT_guest@test.local", role: "EDITOR" }))).toMatchObject({ ok: true });
    await db.user.update({ where: { id: "mdt_guest" }, data: { email: "mdt_new@test.local" } });
    for (const role of ["OWNER", "ADMIN"] as const) {
      const { invites } = await getProjectMembers(P, role);
      expect(invites).toEqual([{ id: expect.any(String), role: "EDITOR", createdAt: expect.any(Date), email: "mdt_guest@test.local" }]);
    }
    for (const role of ["EDITOR", "VIEWER"] as const) expect(await getProjectMembers(P, role)).toMatchObject({ invites: [], members: { length: 3 } });
    // 거절해도 이름은 알리지 않는다
    const { id } = await db.projectInvite.findFirstOrThrow({ where: { projectId: P } });
    expect(await as("guest", () => members.respondInvite(id, false))).toMatchObject({ ok: true });
    const [n] = await db.notification.findMany({ where: { userId: "mdt_admin", type: "INVITE_RESPONSE" } });
    expect(n.title).toBe(`mdt_guest@test.local님이 '${P}' 초대를 거절했습니다`);
  });

  it("초대 요청 횟수를 사람마다 제한한다", async () => {
    const [{ max }] = INVITE_LIMITS;
    const invite = (who: string) => as(who, () => members.inviteMember(P, { email: "mdt_none@test.local", role: "EDITOR" }));
    for (let i = 0; i < max; i++) expect(await invite("owner")).toMatchObject({ error: "해당 이메일로 가입한 사용자가 없습니다." });
    expect(await invite("owner")).toMatchObject({ ok: false, error: expect.stringContaining("요청이 너무 많습니다") });
    expect(await invite("admin")).toMatchObject({ error: "해당 이메일로 가입한 사용자가 없습니다." });
  });

  it.each([
    ["개인 할 일", null],
    ["다른 프로젝트", "mdt_p2"],
  ])("넘겨받은 할 일을 %s로 옮기면 표시를 지운다", async (_, to) => {
    const todos = await import("@/server/actions/todos");
    await db.project.create({
      data: { id: "mdt_p2", name: "mdt_p2", ownerId: "mdt_owner", members: { create: { userId: "mdt_owner", role: "OWNER" } } },
    });
    await addItems("editor");
    await as("editor", () => members.leaveProject(P));
    const { id } = await db.todo.findFirstOrThrow({ where: { projectId: P } });
    expect(await as("owner", () => todos.updateTodo(id, { title: "t2", projectId: P }))).toMatchObject({ ok: true });
    expect(await handedOver()).toEqual([[P, "owner"]]);
    expect(await as("owner", () => todos.updateTodo(id, { title: "t2", projectId: to }))).toMatchObject({ ok: true });
    expect(await handedOver()).toEqual([]);
    expect(await db.todo.findUniqueOrThrow({ where: { id } })).toMatchObject({ projectId: to, createdById: "mdt_owner" });
  });

  it("마이그레이션은 이미 떠난 사람의 자료만 소유자에게 넘긴다", async () => {
    await addItems("guest");
    await addItems("editor");
    await addItems("guest", null);
    const sql = readFileSync("prisma/migrations/20261231110000_hand_over_left_members_items/migration.sql", "utf8").replace(/^--.*$/gm, "");
    // 칸은 이미 추가되어 있으므로 자료를 옮기는 문장만 다시 실행한다
    const updates = sql.split(";").map((s) => s.trim()).filter((s) => s.startsWith("UPDATE"));
    expect(updates).toHaveLength(3);
    for (const statement of updates) await db.$executeRawUnsafe(statement);
    expect((await authors()).map((a) => a.sort())).toEqual(each("editor", "owner"));
    expect(await authors(null)).toEqual(each("guest"));
    expect(await handedOver()).toEqual([[P, "owner"]]);
  });
});
