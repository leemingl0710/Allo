import https from "node:https";
import * as webpush from "web-push";
import { db } from "@/lib/db";

/** 한 건을 기다리는 최대 시간 */
export const PUSH_TIMEOUT_MS = 5_000;
/** 동시에 보내는 최대 건수 */
export const PUSH_CONCURRENCY = 20;
/** 한 묶음 전체의 시간 제한. 워커의 실행 간격(1분)보다 짧아야 다음 실행을 건너뛰지 않는다 */
export const PUSH_BATCH_TIMEOUT_MS = 30_000;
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

/** 저장된 알림을 브라우저 푸시로 보낸다. 실패해도 본 작업(초대, 알림 생성 등)에 영향을 주지 않도록 throw하지 않는다. */
export async function pushNotifications(list: SavedNotification[]) {
  try {
    await sendPushes(
      list.map((n) => ({ userId: n.userId, payload: { title: n.title, body: n.body, link: n.link ?? "/notifications" } })),
    );
  } catch (e) {
    console.error("push error", e);
  }
}

export async function sendPush(userId: string, payload: PushPayload) {
  await sendPushes([{ userId, payload }]);
}

class PushTimeout extends Error {}

/** 시간이 지나면 PushTimeout으로 끝낸다. web-push의 timeout은 소켓이 조용할 때만 세므로 전체 시간은 여기서 잰다. */
function withTimeout<T>(p: Promise<T>, ms: number) {
  let timer: ReturnType<typeof setTimeout>;
  const limit = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new PushTimeout()), ms);
  });
  return Promise.race([p, limit]).finally(() => clearTimeout(timer));
}

async function sendPushes(items: { userId: string; payload: PushPayload }[]) {
  if (!items.length || !configure()) return;
  const subs = await db.pushSubscription.findMany({ where: { userId: { in: [...new Set(items.map((i) => i.userId))] } } });
  if (!subs.length) return;
  const byUser = new Map<string, typeof subs>();
  for (const s of subs) byUser.set(s.userId, [...(byUser.get(s.userId) ?? []), s]);
  const jobs = items.flatMap((i) => (byUser.get(i.userId) ?? []).map((sub) => ({ sub, payload: JSON.stringify(i.payload) })));

  const deadline = Date.now() + PUSH_BATCH_TIMEOUT_MS;
  const gone = new Set<string>();
  const stalled = new Set<string>();
  const count = { failed: 0, timedOut: 0, skipped: 0 };
  const agent = new https.Agent({ keepAlive: true, maxSockets: PUSH_CONCURRENCY });
  let next = 0;
  async function lane() {
    while (next < jobs.length) {
      const { sub, payload } = jobs[next++];
      const left = deadline - Date.now();
      // 응답하지 않은 구독에 남은 알림이 자리를 차지해 다른 사람의 푸시까지 늦추지 않게 한다
      if (left <= 0 || stalled.has(sub.id)) count.skipped++;
      else if (!gone.has(sub.id)) {
        const timeout = Math.min(PUSH_TIMEOUT_MS, left);
        try {
          await withTimeout(
            webpush.sendNotification({ endpoint: sub.endpoint, keys: { p256dh: sub.p256dh, auth: sub.auth } }, payload, {
              timeout,
              agent,
            }),
            timeout,
          );
        } catch (e) {
          const code = (e as { statusCode?: number }).statusCode;
          if (code === 404 || code === 410) gone.add(sub.id);
          else if (e instanceof PushTimeout || (e as Error).message === "Socket timeout") {
            stalled.add(sub.id);
            count.timedOut++;
          } else {
            count.failed++;
            console.error("push failed", code ?? (e as { code?: string }).code);
          }
        }
      }
    }
  }
  try {
    await Promise.all(Array.from({ length: Math.min(PUSH_CONCURRENCY, jobs.length) }, lane));
  } finally {
    agent.destroy(); // 시간이 지나 포기한 요청의 연결도 여기서 끊는다
  }
  if (count.timedOut || count.skipped) console.error("push incomplete", { total: jobs.length, ...count });
  if (gone.size) await db.pushSubscription.deleteMany({ where: { id: { in: [...gone] } } }).catch(() => {});
}
