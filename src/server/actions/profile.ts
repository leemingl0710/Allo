"use server";

import bcrypt from "bcryptjs";
import { revalidatePath } from "next/cache";
import { after } from "next/server";
import { reissueSession, rememberDevice, requireUser, signOut } from "@/auth";
import { db } from "@/lib/db";
import { Prisma } from "@prisma/client";
import { changePasswordSchema, emailSchema, profileSchema } from "@/lib/validators";
import { notifyEmailChanged } from "@/lib/email-changed";
import { checkCode, consumeCode, issueCode, sendStatus } from "@/lib/verification";
import { run, UserError } from "../action-utils";
import { verifyCurrentPassword } from "../attempts";
import { leaveCompanyBlock } from "@/lib/company";
import { markDueTodosChanged } from "@/lib/reminders";
import { getOwnedSharedProjects } from "../queries";
import { z } from "zod";

/** 새 이메일로 변경 인증번호 발송 */
export async function requestEmailChangeCode(rawEmail: string) {
  return run(async () => {
    const user = await requireUser();
    const email = emailSchema.parse(rawEmail);
    if (email === user.email) throw new UserError("현재 이메일과 같습니다.");
    if (await db.user.findUnique({ where: { email }, select: { id: true } })) throw new UserError("이미 사용 중인 이메일입니다.");
    return issueCode(email, "CHANGE_EMAIL", user.id);
  });
}

/** 응답 뒤에 보낸 이메일 변경 인증 메일의 발송 결과 (보내는 중 / 보냄 / 실패). id는 requestEmailChangeCode가 돌려준 값 */
export async function emailChangeCodeStatus(id: string) {
  return run(async () => {
    const user = await requireUser();
    return sendStatus(z.string().min(1).max(64).parse(id), "CHANGE_EMAIL", user.id);
  });
}

export async function updateProfile(input: unknown) {
  return run(async () => {
    const user = await requireUser();
    const { name, email, code, currentPassword } = profileSchema.parse(input);
    if (email === user.email) {
      await db.user.update({ where: { id: user.id }, data: { name } });
    } else {
      // 이메일 변경은 현재 비밀번호와 새 주소로 받은 인증번호가 있어야 한다
      if (await db.user.findUnique({ where: { email } })) throw new UserError("이미 사용 중인 이메일입니다.");
      if (!code) throw new UserError("새 이메일로 받은 인증번호를 입력하세요.");
      if (!currentPassword) throw new UserError("현재 비밀번호를 입력하세요.");
      await verifyCurrentPassword(user.id, currentPassword, "현재 비밀번호가 올바르지 않습니다.");
      const verificationId = await checkCode(email, "CHANGE_EMAIL", code, user.id);
      try {
        await db.$transaction(async (tx) => {
          await tx.user.update({ where: { id: user.id }, data: { name, email, emailVerifiedAt: new Date() } });
          await consumeCode(tx, verificationId);
        });
      } catch (e) {
        // 확인과 변경 사이에 다른 계정이 같은 이메일을 먼저 가져간 경우
        if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002") throw new UserError("이미 사용 중인 이메일입니다.");
        throw e;
      }
      after(() => notifyEmailChanged(user.email, email));
    }
    revalidatePath("/", "layout");
  });
}

export async function changePassword(input: unknown) {
  return run(async () => {
    const user = await requireUser();
    const { currentPassword, newPassword } = changePasswordSchema.parse(input);
    await verifyCurrentPassword(user.id, currentPassword, "현재 비밀번호가 올바르지 않습니다.");
    // 다른 기기의 세션과 푸시 연결은 끝내고, 이 기기는 새 세션으로 이어 쓴다 (푸시는 화면이 syncPush로 다시 연결한다)
    const passwordHash = await bcrypt.hash(newPassword, 10);
    const [{ sessionVersion }] = await db.$transaction([
      db.user.update({
        where: { id: user.id },
        data: { passwordHash, sessionVersion: { increment: 1 } },
        select: { sessionVersion: true },
      }),
      db.pushSubscription.deleteMany({ where: { userId: user.id } }),
    ]);
    await reissueSession(sessionVersion);
    await rememberDevice({ id: user.id, sessionVersion });
  });
}

/** 이 기기를 포함해 모든 기기에서 로그아웃. 푸시 연결도 끊고, 다시 로그인한 기기는 PushSync가 다시 연결한다 */
export async function logoutAllDevices() {
  const res = await run(async () => {
    const user = await requireUser();
    await db.$transaction([
      db.user.update({ where: { id: user.id }, data: { sessionVersion: { increment: 1 } } }),
      db.pushSubscription.deleteMany({ where: { userId: user.id } }),
    ]);
  });
  if (!res.ok) return res;
  await signOut({ redirectTo: "/login" });
  return res;
}

const withdrawSchema = z.object({
  password: z.string().min(1, "비밀번호를 입력하세요."),
  /** 다른 멤버가 있는 소유 프로젝트 처리: projectId -> 새 소유자 userId 또는 "DELETE" */
  decisions: z.record(z.string(), z.string()),
});

export async function deleteAccount(input: unknown) {
  const res = await run(async () => {
    const user = await requireUser();
    const { password, decisions } = withdrawSchema.parse(input);
    await verifyCurrentPassword(user.id, password, "비밀번호가 올바르지 않습니다.");

    const shared = await getOwnedSharedProjects(user.id);
    await db.$transaction(async (tx) => {
      // 회사의 마지막 관리자가 나가면 남은 구성원을 관리할 사람이 없다 (트랜잭션 안에서 다시 읽는다)
      const cur = await tx.user.findUniqueOrThrow({ where: { id: user.id }, select: { companyId: true, isCompanyAdmin: true } });
      if (cur.companyId) {
        const companyId = cur.companyId;
        const [adminCount, memberCount] = await Promise.all([
          tx.user.count({ where: { companyId, isCompanyAdmin: true } }),
          tx.user.count({ where: { companyId } }),
        ]);
        const block = leaveCompanyBlock({ isAdmin: cur.isCompanyAdmin, adminCount, memberCount });
        if (block) throw new UserError(`${block} (설정 → 회사 관리)`);
        // 마지막 구성원이면 회사(와 예전 구성원의 기록)는 남기고 초대만 끈다
        if (memberCount === 1) await tx.company.update({ where: { id: companyId }, data: { inviteCode: null } });
      }
      for (const p of shared) {
        const decision = decisions[p.id];
        if (!decision) throw new UserError(`'${p.name}' 프로젝트의 처리 방법을 선택하세요.`);
        if (decision === "DELETE") {
          await tx.project.delete({ where: { id: p.id } });
          continue;
        }
        if (!p.members.some((m) => m.user.id === decision)) throw new UserError("잘못된 소유자 선택입니다.");
        await tx.projectMember.update({
          where: { projectId_userId: { projectId: p.id, userId: decision } },
          data: { role: "OWNER" },
        });
        await tx.project.update({ where: { id: p.id }, data: { ownerId: decision } });
        // 탈퇴자가 만든 일정/메모가 사라지지 않도록 소유자를 새 소유자로 이관
        await tx.event.updateMany({ where: { projectId: p.id, ownerId: user.id }, data: { ownerId: decision } });
        await tx.memo.updateMany({ where: { projectId: p.id, ownerId: user.id }, data: { ownerId: decision } });
        await tx.todo.updateMany({ where: { projectId: p.id, createdById: user.id }, data: { createdById: decision } });
        await markDueTodosChanged(tx, p.id, decision); // 새 소유자가 보기 전용이었으면 받을 사람이 된다
      }
      // 멤버로만 참여한 공유 프로젝트의 내 작성물도 프로젝트 소유자에게 이관 (팀 자료 보존)
      const memberships = await tx.projectMember.findMany({
        where: { userId: user.id, role: { not: "OWNER" } },
        select: { projectId: true, project: { select: { ownerId: true } } },
      });
      for (const m of memberships) {
        const to = m.project.ownerId;
        await tx.event.updateMany({ where: { projectId: m.projectId, ownerId: user.id }, data: { ownerId: to } });
        await tx.memo.updateMany({ where: { projectId: m.projectId, ownerId: user.id }, data: { ownerId: to } });
        await tx.todo.updateMany({ where: { projectId: m.projectId, createdById: user.id }, data: { createdById: to } });
      }
      // 담당자를 미리 비운다. DB가 사용자를 지우며 비우면 updatedAt이 그대로라 마감 알림 작업이 받을 사람이 바뀐 것을 모른다
      await tx.todo.updateMany({ where: { assigneeId: user.id }, data: { assigneeId: null } });
      await tx.user.delete({ where: { id: user.id } }); // 개인 프로젝트·개인 자료는 cascade 삭제
      // 두 관리자가 동시에 탈퇴해 관리자 없는 회사가 남지 않게 직렬화
    }, { isolationLevel: "Serializable" });
  });
  if (!res.ok) return res;
  await signOut({ redirectTo: "/login?withdrawn=1" });
  return res;
}
