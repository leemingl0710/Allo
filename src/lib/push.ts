import https from "node:https";
import * as webpush from "web-push";
import { db } from "@/lib/db";
import { errorLabel } from "@/lib/error-label";
import {
  claimDeliveries,
  type Delivery,
  type DeliveryOutcome,
  finishDeliveries,
  settleNotifications,
  startedDeliveries,
} from "@/lib/push-delivery";
import { isPushEndpoint } from "@/lib/push-endpoint";

/** 한 건을 기다리는 최대 시간 */
export const PUSH_TIMEOUT_MS = 5_000;
/** 동시에 보내는 최대 건수 */
export const PUSH_CONCURRENCY = 20;
/** 한 묶음 전체의 시간 제한. 워커의 실행 간격(1분)보다 짧아야 다음 실행을 건너뛰지 않는다 */
export const PUSH_BATCH_TIMEOUT_MS = 30_000;
/** 보내지 못한 푸시를 이어 보내는 기한. 더 오래된 알림은 알림 센터에만 남긴다 */
export const PUSH_RETRY_MS = 60 * 60_000;
/** 일정 알림은 늦으면 틀린 말("지금 시작")이 되므로 더 짧게 둔다 (알림 작업이 지난 일정을 되돌아보는 시간과 같다) */
export const EVENT_PUSH_RETRY_MS = 10 * 60_000;
/** 알림을 한 쿼리로 다루는 최대 건수 (Postgres 매개변수 개수 제한) */
const SAVE_CHUNK = 1_000;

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
export type SavedNotification = { id: string; userId: string; title: string; body: string; link: string | null; createdAt: Date };
type PushPayload = { title: string; body: string; link: string };
const SAVED_FIELDS = { id: true, userId: true, title: true, body: true, link: true, createdAt: true } as const;

const chunks = <T>(list: T[], size: number) =>
  Array.from({ length: Math.ceil(list.length / size) }, (_, i) => list.slice(i * size, (i + 1) * size));

/**
 * 알림 센터에 한꺼번에 저장하고, 이번에 새로 만들어진 것만 돌려준다. 푸시는 보내지 않는다.
 * 겹쳐 실행돼도 dedupKey unique 제약으로 한쪽에서만 만들어진다. pushedAt을 비워 두어 푸시가 끊겨도 다음 실행이 이어 보낸다.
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
      data: data.map((n) => ({ ...n, pushedAt: null })),
      skipDuplicates: true,
      select: SAVED_FIELDS,
    }),
  );
  return inserts.length === 1 ? inserts[0] : (await db.$transaction(inserts)).flat();
}

/** 저장된 알림을 브라우저 푸시로 보낸다. 실패해도 본 작업(초대, 알림 생성 등)에 영향을 주지 않도록 throw하지 않는다. */
export async function pushNotifications(list: SavedNotification[]) {
  try {
    await sendPushes(
      list.map((n) => ({
        id: n.id,
        userId: n.userId,
        createdAt: n.createdAt,
        payload: { title: n.title, body: n.body, link: n.link ?? "/notifications" },
      })),
    );
  } catch (e) {
    console.error("push error", e);
  }
}

/** 푸시할 기기가 남은 알림을 모두 보낸다: 방금 저장한 것과, 앞선 실행이 시간 초과·전송 실패·중단으로 남긴 것 */
export async function pushPending() {
  if (!configure()) return;
  const since = (ms: number) => ({ gte: new Date(Date.now() - ms) });
  const list = await db.notification
    .findMany({
      where: {
        pushedAt: null,
        readAt: null,
        createdAt: since(PUSH_RETRY_MS),
        OR: [{ type: { not: "EVENT_REMINDER" } }, { createdAt: since(EVENT_PUSH_RETRY_MS) }],
      },
      orderBy: { createdAt: "asc" },
      select: SAVED_FIELDS,
    })
    .catch((e) => {
      console.error("push error", e);
      return [];
    });
  await pushNotifications(list);
}

/** 푸시 설정이 없거나 잘못되어 보내지 못하면 false */
export async function sendPush(userId: string, payload: PushPayload) {
  return sendPushes([{ userId, payload }]);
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

/** 연결을 맺지 못해 요청이 나가지 않은 오류 */
const NOT_SENT = ["ECONNREFUSED", "ENOTFOUND", "EAI_AGAIN", "EHOSTUNREACH", "ENETUNREACH"];

/** 시간 초과가 아닌 전송 오류의 결과. 다시 보내면 될 수 있는 것만 다음 실행에 남긴다. */
function outcomeOf(e: unknown): DeliveryOutcome {
  const { statusCode, code } = (e ?? {}) as { statusCode?: number; code?: string };
  if (statusCode === 429 || statusCode === 503) return "retry";
  if (statusCode) return statusCode >= 500 ? "unsure" : "done"; // 5xx는 받은 뒤의 오류일 수 있고, 그 밖의 4xx는 다시 보내도 같다
  if (NOT_SENT.includes(code ?? "")) return "retry";
  return ["ECONNRESET", "EPIPE", "ETIMEDOUT"].includes(code ?? "") ? "unsure" : "done"; // 나머지는 구독 키가 깨진 경우 등
}

/** 같은 때 들어온 확인을 모아 쿼리 하나로 묻는다. 앞 쿼리가 도는 동안 들어온 것은 다음 쿼리로 간다. */
function batched(load: (keys: string[]) => Promise<string[]>) {
  let keys: string[] = [];
  let waiting: Promise<Set<string>> | null = null;
  let last: Promise<unknown> = Promise.resolve();
  return async (key: string) => {
    keys.push(key);
    if (!waiting) {
      waiting = last
        .catch(() => {})
        .then(async () => {
          const now = keys;
          keys = [];
          waiting = null;
          return new Set(await load(now));
        });
      last = waiting;
    }
    return (await waiting).has(key);
  };
}

/** id가 있으면 저장된 알림이다. 보내기 직전에 기기별로 맡은 실행만 보내므로 겹쳐 실행돼도 두 번 가지 않는다. */
type PushItem = { id?: string; userId: string; createdAt?: Date; payload: PushPayload };

const deliveryKey = (d: Delivery) => `${d.notificationId} ${d.subscriptionId}`;
const parseKey = (key: string): Delivery => {
  const [notificationId, subscriptionId] = key.split(" ");
  return { notificationId, subscriptionId };
};

/** 푸시 설정이 없거나 잘못되어 있으면 아무것도 하지 않고 false */
async function sendPushes(items: PushItem[]) {
  if (!items.length) return true;
  if (!configure()) return false;
  const saved = await db.pushSubscription.findMany({ where: { userId: { in: [...new Set(items.map((i) => i.userId))] } } });
  // 저장할 때 주소를 확인하기 전부터 있던 구독도 있으므로, 보내기 전에 다시 확인해 알려진 푸시 서비스에만 보낸다
  const subs = saved.filter((s) => isPushEndpoint(s.endpoint));
  if (subs.length < saved.length) {
    const unknown = saved.filter((s) => !isPushEndpoint(s.endpoint)).map((s) => s.id);
    await db.pushSubscription.deleteMany({ where: { id: { in: unknown } } }).catch((e) => console.error("push error", errorLabel(e)));
  }
  const byUser = new Map<string, typeof subs>();
  for (const s of subs) byUser.set(s.userId, [...(byUser.get(s.userId) ?? []), s]);
  const ids = items.flatMap((i) => i.id ?? []);
  if (!subs.length) {
    // 보낼 브라우저가 없는 알림은 끝난 것으로 표시해 다음 실행이 다시 보지 않게 한다
    if (ids.length) await settleNotifications(ids);
    return true;
  }
  // 알림이 생긴 뒤에 켠 브라우저에는 지난 알림을 보내지 않는다
  const targets = (i: PushItem) => (byUser.get(i.userId) ?? []).filter((s) => !i.createdAt || s.createdAt <= i.createdAt);
  const started = new Map(ids.length ? (await startedDeliveries(ids)).map((d) => [deliveryKey(d), d.finished]) : []);
  const keyOf = (i: PushItem, s: { id: string }) => i.id && deliveryKey({ notificationId: i.id, subscriptionId: s.id });

  // 저장된 알림은 맡을 때 구독의 주인도 함께 확인한다
  const claim = batched(async (keys) => (await claimDeliveries(keys.map(parseKey))).map(deliveryKey));
  const finish = batched(async (keys) => {
    await finishDeliveries(
      keys.map((k) => {
        const [outcome, ...key] = k.split(" ");
        return { ...parseKey(key.join(" ")), outcome: outcome as DeliveryOutcome };
      }),
    );
    return keys;
  });
  // 전송이 밀린 사이 구독이 지워지거나 다른 계정으로 넘어갔으면(같은 브라우저에서 계정 전환) 앞 사람의 알림을 보내지 않는다
  const stillMine = batched(async (keys) => {
    const rows = await db.pushSubscription.findMany({
      where: { id: { in: keys.map((k) => k.split(" ")[0]) } },
      select: { id: true, userId: true },
    });
    return rows.map((r) => `${r.id} ${r.userId}`);
  });
  const markStalled = batched(async (ids) => {
    await db.pushSubscription.updateMany({ where: { id: { in: ids } }, data: { stalledAt: new Date() } });
    return ids;
  });

  const deadline = Date.now() + PUSH_BATCH_TIMEOUT_MS;
  const gone = new Set<string>(); // 더 보내지 않을 구독
  const expired = new Set<string>(); // 그중 푸시 서비스가 만료됐다고 답해 지울 구독
  const stalled = new Set<string>();
  const failing = new Set<string>(); // 429·5xx나 연결 실패로 이번에는 그만 보낼 구독
  const recovered = new Set<string>();
  const count = { failed: 0, timedOut: 0, skipped: 0 };
  // 동시에 보내는 수는 아래 lane이 제한한다. maxSockets까지 두면 시간이 지나 포기한 요청이 연결을 쥔 채
  // 다음 요청을 줄 세워, 같은 서버의 정상 구독까지 시간 초과된다
  const agent = new https.Agent({ keepAlive: true });

  async function send(sub: (typeof subs)[number], item: PushItem) {
    const key = keyOf(item, sub);
    if (gone.has(sub.id) || (key && started.get(key))) return;
    // 응답하지 않은 구독에 남은 알림이 자리를 차지해 다른 사람의 푸시까지 늦추지 않게 한다.
    // 맡기 전에 건너뛴 기기는 다음 실행이 이어 보낸다. 한 건을 끝까지 보낼 시간이 없으면 새로 맡지 않는다
    if (stalled.has(sub.id) || failing.has(sub.id) || Date.now() >= deadline - PUSH_TIMEOUT_MS) {
      count.skipped++;
      return;
    }
    try {
      if (key) {
        if (!(await claim(key))) return; // 겹친 실행이 맡았거나, 구독이 지워지거나 다른 계정으로 넘어갔다
      } else if (!(await stillMine(`${sub.id} ${sub.userId}`))) {
        gone.add(sub.id);
        return;
      }
    } catch (e) {
      count.failed++;
      console.error("push error", e);
      return;
    }
    const outcome = await deliver(sub, item);
    // 남기지 못하면 맡은 시간이 지난 뒤 다음 실행이 다시 보낸다
    const save = () => finish(`${outcome} ${key}`);
    if (key) await save().catch(save).catch((e) => console.error("push error", e));
  }

  async function deliver(sub: (typeof subs)[number], item: PushItem): Promise<DeliveryOutcome> {
    const timeout = Math.max(1, Math.min(PUSH_TIMEOUT_MS, deadline - Date.now()));
    try {
      await withTimeout(
        webpush.sendNotification(
          { endpoint: sub.endpoint, keys: { p256dh: sub.p256dh, auth: sub.auth } },
          JSON.stringify({ ...item.payload, tag: item.id }), // tag: 다시 보낸 알림이 두 개로 쌓이지 않게 한다 (public/sw.js)
          { timeout, agent },
        ),
        timeout,
      );
      if (sub.stalledAt) recovered.add(sub.id);
    } catch (e) {
      const code = (e as { statusCode?: number }).statusCode;
      if (code === 404 || code === 410) {
        gone.add(sub.id);
        expired.add(sub.id);
      } else if (e instanceof PushTimeout || (e as Error).message === "Socket timeout") {
        count.timedOut++;
        if (timeout < PUSH_TIMEOUT_MS) return "unsure"; // 묶음이 끝나 가서 덜 기다린 것이라 멈춘 구독으로 보지 않는다
        stalled.add(sub.id);
        recovered.delete(sub.id);
        // 묶음이 끝나기 전에 프로세스가 멈춰도 다음 실행이 뒤로 미루도록 바로 남긴다
        await markStalled(sub.id).catch((e) => console.error("push error", e));
        return "unsure";
      } else {
        count.failed++;
        console.error("push failed", code ?? (e as { code?: string }).code ?? e);
        const outcome = outcomeOf(e);
        if (outcome !== "done") failing.add(sub.id);
        return outcome;
      }
    }
    return "done";
  }

  // 지난번에 응답하지 않은 구독은 맨 뒤에서 하나씩 보낸다. 여전히 응답이 없으면 한 건만 기다리고 나머지는 남긴다
  // 다시 보내는 것은 처음 보내는 것 뒤로 미룬다: 실패가 쌓인 구독이 새 알림의 자리를 차지하지 않게 한다
  const healthy = items.flatMap((i) => targets(i).filter((s) => !s.stalledAt).map((s) => ({ s, i, again: started.has(keyOf(i, s) ?? "") })));
  const ordered = [...healthy.filter((t) => !t.again), ...healthy.filter((t) => t.again)].map(({ s, i }) => () => send(s, i));
  const slow = subs
    .filter((s) => s.stalledAt)
    .map((s) => async () => {
      for (const i of items) if (i.userId === s.userId && targets(i).includes(s)) await send(s, i);
    });
  const tasks = [...ordered, ...slow];
  let next = 0;
  async function lane() {
    while (next < tasks.length) await tasks[next++]();
  }
  try {
    await Promise.all(Array.from({ length: Math.min(PUSH_CONCURRENCY, tasks.length) }, lane));
  } finally {
    agent.destroy(); // 시간이 지나 포기한 요청의 연결도 여기서 끊는다
  }
  if (count.timedOut || count.skipped) console.error("push incomplete", count);
  await Promise.all([
    expired.size ? db.pushSubscription.deleteMany({ where: { id: { in: [...expired] } } }) : null,
    recovered.size ? db.pushSubscription.updateMany({ where: { id: { in: [...recovered] } }, data: { stalledAt: null } }) : null,
  ]).catch((e) => console.error("push error", e));
  if (ids.length) await settleNotifications(ids);
  return true;
}
