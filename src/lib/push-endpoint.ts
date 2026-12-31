import type { Prisma } from "@prisma/client";
import { db } from "@/lib/db";

/** 한 계정에 둘 수 있는 구독(브라우저) 수. 넘으면 연결한 지 오래된 것부터 지운다 */
export const MAX_PUSH_SUBSCRIPTIONS = 20;

/**
 * 브라우저가 구독 주소로 주는 푸시 서비스. 새 브라우저를 지원하려면 여기에 더한다.
 * `*.`로 시작하면 하위 도메인만 받는다.
 */
const PUSH_HOSTS = [
  "fcm.googleapis.com", // Chrome · Edge(Android) · Samsung Internet · Opera
  "android.googleapis.com", // 예전 Chrome
  "jmt17.google.com", // 일부 Android Chrome
  "*.push.services.mozilla.com", // Firefox
  "*.push.apple.com", // Safari
  "*.notify.windows.com", // Edge(Windows)
];

/**
 * https이고 알려진 푸시 서비스이며, 계정 정보나 포트가 붙지 않은 주소.
 * JS와 PostgreSQL(`~`)에서 함께 쓰므로 두 쪽에서 뜻이 같은 문법만 쓴다.
 */
const PATTERN = `^https://(${PUSH_HOSTS.map((h) => h.replaceAll(".", "[.]").replace("*", "([a-z0-9-]+[.])*[a-z0-9-]+")).join("|")})/`;
const VALID = new RegExp(PATTERN);

export const isPushEndpoint = (endpoint: string) => VALID.test(endpoint);

/** 한 계정의 구독 저장과 정리를 트랜잭션이 끝날 때까지 줄 세운다. 정리가 방금 다시 연결된 구독을 지우지 않게 한다 */
export const lockPushSubscriptions = (tx: Pick<Prisma.TransactionClient, "$executeRaw">, userId: string) =>
  tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`push:${userId}`}))`;

/** lockPushSubscriptions로 잠근 트랜잭션에서 부른다. 계정의 구독을 최근에 연결한 것(createdAt)부터 상한만큼만 남긴다. keep(방금 저장한 주소)은 늘 남긴다 */
export async function trimPushSubscriptions(tx: Pick<Prisma.TransactionClient, "pushSubscription">, userId: string, keep?: string) {
  const extra = await tx.pushSubscription.findMany({
    where: { userId, endpoint: { not: keep } },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    skip: MAX_PUSH_SUBSCRIPTIONS - (keep ? 1 : 0),
    select: { id: true },
  });
  // 그사이 같은 브라우저에서 다른 계정으로 넘어간 구독은 지우지 않게 userId도 다시 확인한다
  if (extra.length) await tx.pushSubscription.deleteMany({ where: { userId, id: { in: extra.map((s) => s.id) } } });
}

/** 주소를 검사하기 전에 저장된 구독 중 알려진 푸시 서비스가 아닌 것을 지운다. 알림 작업이 부른다 */
export const deleteUnknownPushSubscriptions = () =>
  db.$executeRaw`DELETE FROM "PushSubscription" WHERE "endpoint" !~ ${PATTERN}`;

/** 위와 같되 한 계정의 구독만 지운다 */
export const deleteUnknownPushSubscriptionsOf = (tx: Pick<Prisma.TransactionClient, "$executeRaw">, userId: string) =>
  tx.$executeRaw`DELETE FROM "PushSubscription" WHERE "userId" = ${userId} AND "endpoint" !~ ${PATTERN}`;
