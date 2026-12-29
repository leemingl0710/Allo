-- 연차 기능 켜기/끄기. 기존 사용자와 회사는 지금처럼 켜진 상태로 둔다
ALTER TABLE "User" ADD COLUMN "leaveEnabled" BOOLEAN NOT NULL DEFAULT true;
ALTER TABLE "Company" ADD COLUMN "leaveEnabled" BOOLEAN NOT NULL DEFAULT true;
