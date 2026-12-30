-- 할 일 알림이 매분 전체를 다시 읽지 않도록 작업별 처리 시각을 남기는 표 (#28)
-- CreateTable
CREATE TABLE "ReminderRun" (
    "job" TEXT NOT NULL,
    "doneAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ReminderRun_pkey" PRIMARY KEY ("job")
);

-- 연결 칸으로 찾는 조회와 삭제 때의 외래 키 확인을 위한 인덱스 (#32)
-- CreateIndex
CREATE INDEX "Event_assigneeId_idx" ON "Event"("assigneeId");

-- CreateIndex
CREATE INDEX "Memo_eventId_idx" ON "Memo"("eventId");

-- CreateIndex
CREATE INDEX "ProjectInvite_projectId_idx" ON "ProjectInvite"("projectId");

-- CreateIndex
CREATE INDEX "PushSubscription_userId_idx" ON "PushSubscription"("userId");

-- CreateIndex
CREATE INDEX "Todo_eventId_idx" ON "Todo"("eventId");

-- CreateIndex
CREATE INDEX "Todo_assigneeId_idx" ON "Todo"("assigneeId");

