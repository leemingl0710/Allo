"use server";

import { revalidatePath } from "next/cache";
import { auth, requireUser } from "@/auth";
import { db } from "@/lib/db";
import { deleteUnknownPushSubscriptionsOf, isPushEndpoint, lockPushSubscriptions, trimPushSubscriptions } from "@/lib/push-endpoint";
import { takeRateLimit, testPushRules } from "@/lib/rate-limit";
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
/** 새로 저장할 때만 쓴다. 연결을 끊거나 확인하는 쪽은 예전 구독도 다룰 수 있게 subSchema를 쓴다 */
const newSubSchema = z.object({
  endpoint: z.string().max(2_000).refine(isPushEndpoint, "이 브라우저의 푸시 서비스는 지원하지 않습니다."),
  keys: z.object({ p256dh: z.string().min(1).max(200), auth: z.string().min(1).max(200) }),
});

export async function savePushSubscription(input: unknown) {
  return run(async () => {
    const user = await requireUser();
    const s = newSubSchema.parse(input);
    return db.$transaction(async (tx) => {
      await lockPushSubscriptions(tx, user.id);
      // 이미 있는 구독은 내 것이거나 키(p256dh·auth)까지 같을 때만 고친다.
      // 키는 구독한 브라우저만 알기 때문에 endpoint만 아는 다른 사용자는 구독을 가로챌 수 없다.
      // 연결되면 true, 같은 endpoint가 다른 사용자에게 다른 키로 남아 있어 연결할 수 없으면 false
      const claim = async () => {
        const now = new Date();
        // 앱을 열 때마다 다시 저장하므로 쓴 시각을 새로 적어, 상한을 넘을 때 요즘 쓰지 않는 브라우저부터 지우게 한다.
        // 연결한 시각(createdAt)은 그대로 두어야 아직 보내지 못한 알림을 이어 보낸다
        const own = await tx.pushSubscription.updateMany({
          where: { endpoint: s.endpoint, userId: user.id },
          data: { p256dh: s.keys.p256dh, auth: s.keys.auth, lastUsedAt: now },
        });
        if (own.count) return true;
        // 다른 계정에서 넘어온 구독은 지금 연결한 것으로 친다
        const moved = await tx.pushSubscription.updateMany({
          where: { endpoint: s.endpoint, p256dh: s.keys.p256dh, auth: s.keys.auth },
          data: { userId: user.id, createdAt: now, lastUsedAt: now },
        });
        return moved.count > 0;
      };
      const create = async () =>
        (
          await tx.pushSubscription.createMany({
            data: { userId: user.id, endpoint: s.endpoint, p256dh: s.keys.p256dh, auth: s.keys.auth },
            skipDuplicates: true,
          })
        ).count > 0;
      // 다른 요청이 같은 주소를 먼저 만들었으면 다시 시도하면 연결된다
      if (!((await claim()) || (await create()) || (await claim()))) return false;
      await trimPushSubscriptions(tx, user.id, s.endpoint);
      return true;
    });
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
    const { limited } = await db.$transaction((tx) => takeRateLimit(tx, testPushRules(user.id)));
    if (limited !== null) throw new UserError(limited);
    await db.$transaction(async (tx) => {
      await lockPushSubscriptions(tx, user.id);
      await deleteUnknownPushSubscriptionsOf(tx, user.id);
      await trimPushSubscriptions(tx, user.id);
    });
    const n = await db.pushSubscription.count({ where: { userId: user.id } });
    if (!n) throw new UserError("이 계정에 등록된 푸시 구독이 없습니다.");
    const sent = await sendPush(user.id, { title: "Allo 테스트 알림", body: "푸시 알림이 정상적으로 동작합니다.", link: "/today" });
    if (!sent) throw new UserError("서버의 푸시 설정이 올바르지 않아 보내지 못했습니다.");
  });
}
