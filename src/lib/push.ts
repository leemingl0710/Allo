import * as webpush from "web-push";
import { db } from "@/lib/db";

/** 알림을 한 쿼리로 다루는 최대 건수 (Postgres 매개변수 개수 제한) */
const SAVE_CHUNK = 1_000;

let configured = false;
function configure() {
  if (configured) return true;
  const pub = process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY;
  const priv = process.env.VAPID_PRIVATE_KEY;
  if (!pub || !priv) return false;
  webpush.setVapidDetails(process.env.VAPID_SUBJECT || "mailto:admin@example.com", pub, priv);
  configured = true;
  return true;
}

export type NotifyInput = { userId: string; type: string; title: string; body?: string; link?: string; dedupKey?: string };
export type SavedNotification = { userId: string; title: string; body: string; link: string | null };
type PushPayload = { title: string; body: string; link: string };

const chunks = <T>(list: T[], size: number) =>
  Array.from({ length: Math.ceil(list.length / size) }, (_, i) => list.slice(i * size, (i + 1) * size));

/**
 * 알림 센터에 한꺼번에 저장하고, 이번에 새로 만들어진 것만 돌려준다. 푸시는 보내지 않는다.
 * 겹쳐 실행돼도 dedupKey unique 제약으로 한쪽에서만 만들어지므로, 돌려받은 것만 푸시하면 두 번 가지 않는다.
 * 하나라도 실패하면 모두 저장하지 않는다 (일부만 저장되면 다음 실행에서 걸러져 푸시가 빠진다).
 */
export async function saveNotifications(list: NotifyInput[]): Promise<SavedNotification[]> {
  const keys = list.flatMap((n) => n.dedupKey ?? []);
  const sent = new Set<string | null>();
  for (const part of chunks(keys, SAVE_CHUNK)) {
    const rows = await db.notification.findMany({ where: { dedupKey: { in: part } }, select: { dedupKey: true } });
    for (const r of rows) sent.add(r.dedupKey);
  }
  const fresh = list
    .filter((n) => !n.dedupKey || !sent.has(n.dedupKey))
    // 겹친 실행끼리 서로의 줄을 기다리다 교착되지 않게 늘 같은 순서로 넣는다
    .sort((a, b) => ((a.dedupKey ?? "") < (b.dedupKey ?? "") ? -1 : 1));
  if (!fresh.length) return [];
  const inserts = chunks(fresh, SAVE_CHUNK).map((data) =>
    db.notification.createManyAndReturn({
      data,
      skipDuplicates: true,
      select: { userId: true, title: true, body: true, link: true },
    }),
  );
  return inserts.length === 1 ? inserts[0] : (await db.$transaction(inserts)).flat();
}

/** 알림 센터에 저장하고 브라우저 푸시를 보낸다. dedupKey가 이미 있으면 아무것도 하지 않는다. */
export async function notify(n: NotifyInput) {
  await pushNotifications(await saveNotifications([n]));
}

/** 저장된 알림을 브라우저 푸시로 보낸다. 실패해도 본 작업(초대, 알림 생성 등)에 영향을 주지 않도록 throw하지 않는다. */
export async function pushNotifications(list: SavedNotification[]) {
  for (const n of list) {
    try {
      await sendPush(n.userId, { title: n.title, body: n.body, link: n.link ?? "/notifications" });
    } catch (e) {
      console.error("push error", e);
    }
  }
}

export async function sendPush(userId: string, payload: PushPayload) {
  if (!configure()) return;
  const subs = await db.pushSubscription.findMany({ where: { userId: { in: [userId] } } });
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
}
