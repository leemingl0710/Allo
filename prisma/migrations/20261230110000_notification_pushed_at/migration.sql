-- 보내지 못한 푸시를 다음 실행이 이어 보내기 위한 상태 (#28)
-- 기본값이 지금 시각이라 이미 있는 알림과, 배포가 끝나기 전 예전 코드가 만드는 알림은 모두 '이미 보냄'이 된다
-- AlterTable
ALTER TABLE "Notification" ADD COLUMN     "pushedAt" TIMESTAMP(3) DEFAULT CURRENT_TIMESTAMP;

-- AlterTable
ALTER TABLE "PushSubscription" ADD COLUMN     "stalledAt" TIMESTAMP(3);

-- CreateIndex
CREATE INDEX "Notification_pushedAt_createdAt_idx" ON "Notification"("pushedAt", "createdAt");

