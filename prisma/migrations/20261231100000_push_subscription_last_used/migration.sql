-- 연결한 시각(createdAt)과 마지막으로 쓴 시각을 나눈다. 이미 있는 구독은 연결한 시각에서 시작한다
ALTER TABLE "PushSubscription" ADD COLUMN "lastUsedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;
UPDATE "PushSubscription" SET "lastUsedAt" = "createdAt";
