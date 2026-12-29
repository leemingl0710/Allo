"use server";

import { revalidatePath } from "next/cache";
import { Prisma } from "@prisma/client";
import { auth, requireUser } from "@/auth";
import { db } from "@/lib/db";
import { run, UserError } from "../action-utils";
import { z } from "zod";

export async function markNotificationRead(id: string) {
  return run(async () => {
    const user = await requireUser();
    await db.notification.updateMany({ where: { id, userId: user.id, readAt: null }, data: { readAt: new Date() } });
    revalidatePath("/", "layout");
  });
}

export async function markAllNotificationsRead() {
  return run(async () => {
    const user = await requireUser();
    await db.notification.updateMany({ where: { userId: user.id, readAt: null }, data: { readAt: new Date() } });
    revalidatePath("/", "layout");
  });
}

export async function deleteReadNotifications() {
  return run(async () => {
    const user = await requireUser();
    await db.notification.deleteMany({ where: { userId: user.id, readAt: { not: null } } });
    revalidatePath("/", "layout");
  });
}

const subSchema = z.object({
  endpoint: z.string().url(),
  keys: z.object({ p256dh: z.string().min(1), auth: z.string().min(1) }),
});

export async function savePushSubscription(input: unknown) {
  return run(async () => {
    const user = await requireUser();
    const s = subSchema.parse(input);
    // 이미 있는 구독은 내 것이거나 키(p256dh·auth)까지 같을 때만 고친다.
    // 키는 구독한 브라우저만 알기 때문에 endpoint만 아는 다른 사용자는 구독을 가로챌 수 없다.
    // 연결되면 true, 같은 endpoint가 다른 사용자에게 다른 키로 남아 있어 연결할 수 없으면 false
    const claim = async () =>
      (
        await db.pushSubscription.updateMany({
          where: { endpoint: s.endpoint, OR: [{ userId: user.id }, { p256dh: s.keys.p256dh, auth: s.keys.auth }] },
          data: { userId: user.id, p256dh: s.keys.p256dh, auth: s.keys.auth },
        })
      ).count > 0;
    if (await claim()) return true;
    try {
      await db.pushSubscription.create({
        data: { userId: user.id, endpoint: s.endpoint, p256dh: s.keys.p256dh, auth: s.keys.auth },
      });
      return true;
    } catch (e) {
      if (!(e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002")) throw e;
      // 같은 브라우저에서 동시에 저장해 먼저 만들어졌으면 다시 시도하면 연결된다
      return claim();
    }
  });
}

/**
 * 로그인 없이 이 브라우저 구독과 서버 계정의 연결을 끊는다(로그인 화면, 다른 계정으로 들어왔을 때).
 * endpoint와 키(p256dh·auth)가 모두 맞아야 지운다. auth는 구독한 브라우저만 아는 비밀값이라
 * 그 브라우저 자신만 끊을 수 있고, 끊는 것 말고는 할 수 있는 일이 없다.
 */
export async function detachPushSubscription(input: unknown) {
  return run(async () => {
    const s = subSchema.parse(input);
    // 지금 로그인한 사용자가 방금 켠 구독을 늦게 도착한 정리 요청이 지우지 않게 한다
    const me = (await auth())?.user?.id;
    await db.pushSubscription.deleteMany({
      where: { endpoint: s.endpoint, p256dh: s.keys.p256dh, auth: s.keys.auth, ...(me ? { userId: { not: me } } : {}) },
    });
  });
}

/**
 * 켠 사람 기록이 생기기 전에 켠 구독인지 확인한다: 이 브라우저 구독이 이미 지금 사용자에게 연결돼 있으면 true.
 * 서버에 이미 연결된 경우만 인정하므로 다른 사람의 브라우저 구독을 새로 가져오지는 않는다.
 */
export async function isPushSubscriptionMine(input: unknown) {
  return run(async () => {
    const user = await requireUser();
    const s = subSchema.parse(input);
    const n = await db.pushSubscription.count({
      where: { endpoint: s.endpoint, p256dh: s.keys.p256dh, auth: s.keys.auth, userId: user.id },
    });
    return n > 0;
  });
}

export async function removePushSubscription(endpoint: string) {
  return run(async () => {
    const user = await requireUser();
    await db.pushSubscription.deleteMany({ where: { endpoint, userId: user.id } });
  });
}

export async function sendTestPush() {
  return run(async () => {
    const user = await requireUser();
    const { sendPush } = await import("@/lib/push");
    const n = await db.pushSubscription.count({ where: { userId: user.id } });
    if (!n) throw new UserError("이 계정에 등록된 푸시 구독이 없습니다.");
    const sent = await sendPush(user.id, { title: "Allo 테스트 알림", body: "푸시 알림이 정상적으로 동작합니다.", link: "/today" });
    if (!sent) throw new UserError("서버의 푸시 설정이 올바르지 않아 보내지 못했습니다.");
  });
}
