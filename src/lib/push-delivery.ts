import { Prisma } from "@prisma/client";
import { db } from "@/lib/db";

/** 결과를 모르는 전송(시간 초과 등)을 다시 해 보는 횟수까지 합친 최대 시도 수. 갔는데 답만 늦은 푸시를 끝없이 되풀이하지 않게 한다 */
export const PUSH_MAX_ATTEMPTS = 3;
/** 맡은 채 멈춘 실행의 전송을 다음 실행이 넘겨받기까지의 시간. 한 건을 보내는 시간(5초)보다 넉넉히 길어야 한다 */
const LEASE_SEC = 30;

/** done: 끝났다(보냈거나 다시 보내도 소용없다) / unsure: 갔는지 모른다 / retry: 가지 않은 것이 확실해 시도 수에서 뺀다 */
export type DeliveryOutcome = "done" | "unsure" | "retry";
export type Delivery = { notificationId: string; subscriptionId: string };

// 서버마다 시계가 달라도 어긋나지 않게 DB 시각을 쓴다 (Prisma는 시각을 UTC로 저장한다)
const NOW = Prisma.sql`(now() AT TIME ZONE 'UTC')`;

/**
 * 알림 × 기기마다 이번에 보낼 것을 맡고, 맡은 것만 돌려준다. 겹쳐 실행돼도 한쪽만 맡는다.
 * 모두 끝난 알림(pushedAt), 이미 끝났거나 다른 실행이 보내는 중인 기기, 그사이 지워지거나 주인이 바뀐 구독은 빠진다.
 * 알림을 잠가 두어, settleNotifications가 기록을 지우는 순간과 겹쳐도 끝난 알림을 다시 맡지 않는다.
 * 다른 작업(읽음 표시, 탈퇴 등)이 잠근 줄은 기다리지 않고 다음 실행에 맡겨 서로 물리지 않게 한다.
 */
export async function claimDeliveries(list: Delivery[]) {
  return db.$queryRaw<Delivery[]>`
    INSERT INTO "PushDelivery" AS d ("notificationId", "subscriptionId", "retryAt", "attempts")
    SELECT n."id", s."id", ${NOW} + ${LEASE_SEC} * interval '1 second', 1
    FROM unnest(${list.map((d) => d.notificationId)}::text[], ${list.map((d) => d.subscriptionId)}::text[]) AS k(n, s)
    JOIN "Notification" n ON n."id" = k.n AND n."pushedAt" IS NULL
    JOIN "PushSubscription" s ON s."id" = k.s AND s."userId" = n."userId"
    ORDER BY n."id", s."id"
    FOR SHARE OF n SKIP LOCKED FOR KEY SHARE OF s SKIP LOCKED
    ON CONFLICT ("notificationId", "subscriptionId") DO UPDATE
      SET "retryAt" = EXCLUDED."retryAt", "attempts" = d."attempts" + 1
      WHERE d."retryAt" <= ${NOW} AND d."attempts" < ${PUSH_MAX_ATTEMPTS}
    RETURNING d."notificationId", d."subscriptionId"`;
}

/**
 * 맡은 전송의 결과를 남긴다. 다시 보낼 것은 다음 실행이 맡을 수 있게 풀어 준다.
 * 겹친 실행의 claimDeliveries와 교착되지 않게 같은 순서로 잠근 뒤 고친다.
 */
export async function finishDeliveries(list: (Delivery & { outcome: DeliveryOutcome })[]) {
  await db.$executeRaw`
    WITH k AS (
      SELECT d."notificationId" AS n, d."subscriptionId" AS s, r.outcome
      FROM unnest(
        ${list.map((d) => d.notificationId)}::text[], ${list.map((d) => d.subscriptionId)}::text[], ${list.map((d) => d.outcome)}::text[]
      ) AS r(n, s, outcome)
      JOIN "PushDelivery" d ON d."notificationId" = r.n AND d."subscriptionId" = r.s
      ORDER BY d."notificationId", d."subscriptionId"
      FOR UPDATE OF d
    )
    UPDATE "PushDelivery" d
    SET "retryAt" = CASE WHEN k.outcome = 'done' OR (k.outcome = 'unsure' AND d."attempts" >= ${PUSH_MAX_ATTEMPTS}) THEN NULL ELSE ${NOW} END,
      "attempts" = d."attempts" - CASE WHEN k.outcome = 'retry' THEN 1 ELSE 0 END
    FROM k
    WHERE d."notificationId" = k.n AND d."subscriptionId" = k.s`;
}

/** 한 번이라도 맡은 기기의 기록. 끝난 기기를 다시 맡아 보지 않고, 다시 보내는 것을 뒤로 미루는 데 쓴다. */
export async function startedDeliveries(notificationIds: string[]) {
  return db.$queryRaw<(Delivery & { finished: boolean })[]>`
    SELECT "notificationId", "subscriptionId", "retryAt" IS NULL AS finished FROM "PushDelivery"
    WHERE "notificationId" = ANY(${notificationIds}::text[])`;
}

/**
 * 보낼 기기가 더 없는 알림에 pushedAt을 채우고, 필요 없어진 기기별 기록을 지운다.
 * 다른 작업이 잠근 알림은 기다리지 않고 다음 실행에 맡긴다.
 * 알림이 생긴 뒤에 켠 기기는 보낼 기기로 치지 않는다 (sendPushes와 같은 기준).
 */
export async function settleNotifications(ids: string[]) {
  await db.$executeRaw`
    WITH ready AS (
      SELECT n."id" FROM "Notification" n
      WHERE n."id" = ANY(${ids}::text[]) AND n."pushedAt" IS NULL AND NOT EXISTS (
        SELECT 1 FROM "PushSubscription" s
        LEFT JOIN "PushDelivery" d ON d."subscriptionId" = s."id" AND d."notificationId" = n."id"
        WHERE s."userId" = n."userId" AND s."createdAt" <= n."createdAt"
          AND (d."notificationId" IS NULL
            OR (d."retryAt" IS NOT NULL AND (d."attempts" < ${PUSH_MAX_ATTEMPTS} OR d."retryAt" > ${NOW})))
      )
      ORDER BY n."id"
      FOR NO KEY UPDATE OF n SKIP LOCKED
    ), done AS (
      UPDATE "Notification" n SET "pushedAt" = ${NOW} FROM ready WHERE n."id" = ready."id" RETURNING n."id"
    )
    DELETE FROM "PushDelivery" d USING done WHERE d."notificationId" = done."id"`;
}
