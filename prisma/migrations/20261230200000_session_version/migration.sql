-- 비밀번호를 바꾸거나 모든 기기에서 로그아웃하면 올라가, 그 전에 로그인한 세션을 끝내는 번호
-- 이미 있는 사용자는 0이 되고, 번호가 없는 예전 세션도 0으로 보므로 배포해도 로그아웃되지 않는다
-- AlterTable
ALTER TABLE "User" ADD COLUMN     "sessionVersion" INTEGER NOT NULL DEFAULT 0;
