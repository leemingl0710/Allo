"use server";

import { revalidatePath } from "next/cache";
import { requireUser } from "@/auth";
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
    await db.pushSubscription.upsert({
      where: { endpoint: s.endpoint },
      create: { userId: user.id, endpoint: s.endpoint, p256dh: s.keys.p256dh, auth: s.keys.auth },
      update: { userId: user.id, p256dh: s.keys.p256dh, auth: s.keys.auth },
    });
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
    await sendPush(user.id, { title: "Allo 테스트 알림", body: "푸시 알림이 정상적으로 동작합니다.", link: "/today" });
  });
}
