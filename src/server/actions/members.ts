"use server";

import { revalidatePath } from "next/cache";
import { after } from "next/server";
import { requireUser } from "@/auth";
import { db } from "@/lib/db";
import { requireProject } from "@/lib/authz";
import { canManageMember, ROLE_LABEL, type Role } from "@/lib/permissions";
import { pushNotifications, saveNotifications, type NotifyInput } from "@/lib/push";
import { inviteRules, takeRateLimit } from "@/lib/rate-limit";
import { markDueTodosChanged } from "@/lib/reminders";
import { inviteSchema, ROLES } from "@/lib/validators";
import { handOverProjectItems } from "../authorship";
import { run, UserError } from "../action-utils";
import { ForbiddenError } from "@/lib/authz";
import { z } from "zod";

/** 알림 저장은 기다리고, 푸시는 응답을 보낸 뒤에 보낸다 (느린 푸시 서버가 버튼을 멈추지 않게) */
async function notify(n: NotifyInput) {
  const saved = await saveNotifications([n]);
  if (saved.length) after(() => pushNotifications(saved));
}

export async function inviteMember(projectId: string, input: unknown) {
  return run(async () => {
    const user = await requireUser();
    const myRole = await requireProject(user.id, projectId, "manageMembers");
    const { email, role } = inviteSchema.parse(input);
    if (role === "ADMIN" && myRole !== "OWNER") throw new ForbiddenError("관리자 초대는 소유자만 할 수 있습니다.");
    // 가입 여부를 찾기 전에 세고 따로 저장한다: 초대하지 못한 요청도 횟수에 남는다
    const { limited } = await db.$transaction((tx) => takeRateLimit(tx, inviteRules(user.id)));
    if (limited) throw new UserError(limited);
    const invitee = await db.user.findUnique({ where: { email }, select: { id: true } });
    if (!invitee) throw new UserError("해당 이메일로 가입한 사용자가 없습니다.");
    const already = await db.projectMember.findUnique({
      where: { projectId_userId: { projectId, userId: invitee.id } },
    });
    if (already) throw new UserError("이미 프로젝트 멤버입니다.");
    const pending = await db.projectInvite.findFirst({ where: { projectId, inviteeId: invitee.id, status: "PENDING" } });
    if (pending) throw new UserError("이미 초대를 보냈습니다.");
    const project = await db.project.findUniqueOrThrow({ where: { id: projectId }, select: { name: true } });
    const invite = await db.projectInvite.create({ data: { projectId, inviterId: user.id, inviteeId: invitee.id, email, role } });
    await notify({
      userId: invitee.id,
      type: "INVITE",
      title: `${user.name}님이 '${project.name}' 프로젝트에 초대했습니다`,
      body: `역할: ${ROLE_LABEL[role]}`,
      link: "/notifications",
      dedupKey: `invite:${invite.id}`,
    });
    revalidatePath(`/projects/${projectId}`);
  });
}

export async function cancelInvite(inviteId: string) {
  return run(async () => {
    const user = await requireUser();
    const inv = await db.projectInvite.findUnique({ where: { id: inviteId } });
    if (!inv || inv.status !== "PENDING") throw new UserError("초대를 찾을 수 없습니다.");
    await requireProject(user.id, inv.projectId, "manageMembers");
    await db.projectInvite.delete({ where: { id: inviteId } });
    revalidatePath(`/projects/${inv.projectId}`);
  });
}

export async function respondInvite(inviteId: string, accept: boolean) {
  return run(async () => {
    const user = await requireUser();
    const inv = await db.projectInvite.findUnique({ where: { id: inviteId }, include: { project: true } });
    if (!inv || inv.inviteeId !== user.id || inv.status !== "PENDING") throw new UserError("유효하지 않은 초대입니다.");
    await db.$transaction(async (tx) => {
      await tx.projectInvite.update({ where: { id: inviteId }, data: { status: accept ? "ACCEPTED" : "DECLINED" } });
      if (!accept) return;
      await tx.projectMember.upsert({
        where: { projectId_userId: { projectId: inv.projectId, userId: user.id } },
        create: { projectId: inv.projectId, userId: user.id, role: inv.role },
        update: {},
      });
      await markDueTodosChanged(tx, inv.projectId, user.id);
    });
    // 거절했으면 이름 대신 초대할 때 입력한 이메일로 알린다
    const who = accept ? user.name : (inv.email ?? "초대한 사용자");
    await notify({
      userId: inv.inviterId,
      type: "INVITE_RESPONSE",
      title: `${who}님이 '${inv.project.name}' 초대를 ${accept ? "수락" : "거절"}했습니다`,
      link: `/projects/${inv.projectId}?tab=members`,
    });
    revalidatePath("/", "layout");
    return { projectId: accept ? inv.projectId : null };
  });
}

export async function changeMemberRole(projectId: string, userId: string, role: string) {
  return run(async () => {
    const user = await requireUser();
    const newRole = z.enum(ROLES).parse(role) as Role;
    const myRole = await requireProject(user.id, projectId, "manageMembers");
    if (userId === user.id) throw new UserError("자신의 역할은 바꿀 수 없습니다.");
    const target = await db.projectMember.findUnique({ where: { projectId_userId: { projectId, userId } } });
    if (!target) throw new UserError("멤버를 찾을 수 없습니다.");
    if (!canManageMember(myRole, target.role, newRole)) throw new ForbiddenError();
    await db.$transaction(async (tx) => {
      await tx.projectMember.update({ where: { projectId_userId: { projectId, userId } }, data: { role: newRole } });
      await markDueTodosChanged(tx, projectId, userId);
    });
    revalidatePath(`/projects/${projectId}`);
  });
}

export async function removeMember(projectId: string, userId: string) {
  return run(async () => {
    const user = await requireUser();
    const myRole = await requireProject(user.id, projectId, "manageMembers");
    if (userId === user.id) throw new UserError("자신은 '프로젝트 나가기'를 이용하세요.");
    const target = await db.projectMember.findUnique({ where: { projectId_userId: { projectId, userId } } });
    if (!target) throw new UserError("멤버를 찾을 수 없습니다.");
    if (!canManageMember(myRole, target.role)) throw new ForbiddenError();
    await removeMembership(projectId, userId);
    const project = await db.project.findUniqueOrThrow({ where: { id: projectId }, select: { name: true } });
    await notify({ userId, type: "REMOVED", title: `'${project.name}' 프로젝트에서 제외되었습니다` });
    revalidatePath(`/projects/${projectId}`);
  });
}

/** 멤버십 삭제 + 그 사람에게 걸린 담당자 지정 해제 + 그 사람이 만든 자료의 작성자를 프로젝트 소유자로 */
async function removeMembership(projectId: string, userId: string) {
  await db.$transaction(async (tx) => {
    await tx.projectMember.delete({ where: { projectId_userId: { projectId, userId } } });
    await tx.event.updateMany({ where: { projectId, assigneeId: userId }, data: { assigneeId: null } });
    await tx.todo.updateMany({ where: { projectId, assigneeId: userId }, data: { assigneeId: null } });
    await handOverProjectItems(tx, userId, projectId);
  });
}

export async function leaveProject(projectId: string) {
  return run(async () => {
    const user = await requireUser();
    const role = await requireProject(user.id, projectId, "view");
    if (role === "OWNER") throw new UserError("소유자는 소유권을 이전한 뒤에 나갈 수 있습니다.");
    await removeMembership(projectId, user.id);
    revalidatePath("/", "layout");
  });
}

export async function transferOwnership(projectId: string, newOwnerId: string) {
  return run(async () => {
    const user = await requireUser();
    await requireProject(user.id, projectId, "deleteProject"); // OWNER만
    const target = await db.projectMember.findUnique({
      where: { projectId_userId: { projectId, userId: newOwnerId } },
    });
    if (!target || newOwnerId === user.id) throw new UserError("이전할 멤버를 찾을 수 없습니다.");
    await db.$transaction(async (tx) => {
      await tx.projectMember.update({ where: { projectId_userId: { projectId, userId: newOwnerId } }, data: { role: "OWNER" } });
      await tx.projectMember.update({ where: { projectId_userId: { projectId, userId: user.id } }, data: { role: "ADMIN" } });
      await tx.project.update({ where: { id: projectId }, data: { ownerId: newOwnerId } });
      await markDueTodosChanged(tx, projectId, newOwnerId);
    });
    revalidatePath("/", "layout");
  });
}
