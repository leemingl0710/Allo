-- 일정이 삭제돼도 연결된 메모는 남기고 연결만 끊는다
ALTER TABLE "Memo" DROP CONSTRAINT "Memo_eventId_fkey";

ALTER TABLE "Memo" ADD CONSTRAINT "Memo_eventId_fkey" FOREIGN KEY ("eventId") REFERENCES "Event"("id") ON DELETE SET NULL ON UPDATE CASCADE;
