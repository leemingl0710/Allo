import * as webpush from "web-push";
import { db } from "@/lib/db";

let configured: boolean | undefined;
/** 푸시를 보낼 수 있는지. 설정이 잘못되어 있으면 한 번만 경고하고 푸시 없이 계속한다. */
function configure() {
  if (configured !== undefined) return configured;
  const pub = process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY;
  const priv = process.env.VAPID_PRIVATE_KEY;
  if (!pub || !priv) return false;
  try {
    webpush.setVapidDetails(process.env.VAPID_SUBJECT || "mailto:admin@example.com", pub, priv);
    configured = true;
  } catch (e) {
    // web-push는 오류 문구 뒤에 설정값을 붙이므로 첫 문장만 남긴다
    const reason = e instanceof Error ? e.message.split(". ")[0] : "알 수 없는 오류";
    console.warn(`VAPID 설정이 잘못되어 브라우저 푸시를 보내지 않습니다 (${reason}). VAPID_SUBJECT는 mailto: 또는 https:// 로 시작해야 합니다.`);
    configured = false;
  }
  return configured;
}

export type NotifyInput = { userId: string; type: string; title: string; body?: string; link?: string; dedupKey?: string };

/** 알림 센터에 저장하고 브라우저 푸시를 보낸다. dedupKey가 이미 있으면 아무것도 하지 않는다. */
export async function notify(n: NotifyInput) {
  if (n.dedupKey) {
    const exists = await db.notification.findUnique({ where: { dedupKey: n.dedupKey }, select: { id: true } });
    if (exists) return false;
  }
  try {
    await db.notification.create({ data: { ...n, body: n.body ?? "" } });
  } catch (e) {
    // 동시에 같은 dedupKey 생성 시 unique 충돌
    if ((e as { code?: string }).code === "P2002") return false;
    throw e;
  }
  // 푸시 실패가 본 작업(초대, 알림 생성 등)을 실패시키지 않도록
  try {
    await sendPush(n.userId, { title: n.title, body: n.body ?? "", link: n.link ?? "/notifications" });
  } catch (e) {
    console.error("push error", e);
  }
  return true;
}

/** 푸시 설정이 없거나 잘못되어 보내지 못하면 false */
export async function sendPush(userId: string, payload: { title: string; body: string; link: string }) {
  if (!configure()) return false;
  const subs = await db.pushSubscription.findMany({ where: { userId } });
  await Promise.all(
    subs.map(async (s) => {
      try {
        await webpush.sendNotification(
          { endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } },
          JSON.stringify(payload),
        );
      } catch (e) {
        const code = (e as { statusCode?: number }).statusCode;
        if (code === 404 || code === 410) await db.pushSubscription.delete({ where: { id: s.id } }).catch(() => {});
        else console.error("push failed", code);
      }
    }),
  );
  return true;
}
