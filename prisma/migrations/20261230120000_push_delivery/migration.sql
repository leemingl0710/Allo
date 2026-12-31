-- 푸시 전송 상태를 기기(구독)별로 남긴다 (#49)
-- 표만 더하므로 예전 코드는 그대로 돈다. 아직 보내지 않은 알림은 기록이 없어 다음 실행이 모든 기기로 보낸다
-- CreateTable
CREATE TABLE "PushDelivery" (
    "notificationId" TEXT NOT NULL,
    "subscriptionId" TEXT NOT NULL,
    "retryAt" TIMESTAMP(3),
    "attempts" INTEGER NOT NULL DEFAULT 1,

    CONSTRAINT "PushDelivery_pkey" PRIMARY KEY ("notificationId","subscriptionId")
);

-- CreateIndex
CREATE INDEX "PushDelivery_subscriptionId_idx" ON "PushDelivery"("subscriptionId");

-- AddForeignKey
ALTER TABLE "PushDelivery" ADD CONSTRAINT "PushDelivery_notificationId_fkey" FOREIGN KEY ("notificationId") REFERENCES "Notification"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PushDelivery" ADD CONSTRAINT "PushDelivery_subscriptionId_fkey" FOREIGN KEY ("subscriptionId") REFERENCES "PushSubscription"("id") ON DELETE CASCADE ON UPDATE CASCADE;

