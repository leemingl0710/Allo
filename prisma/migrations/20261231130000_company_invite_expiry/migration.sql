-- 회사 초대 링크에 기한을 둔다. 지금 쓰고 있는 링크는 이 마이그레이션부터 30일 동안 더 쓸 수 있다
-- AlterTable
ALTER TABLE "Company" ADD COLUMN     "inviteExpiresAt" TIMESTAMP(3);

UPDATE "Company" SET "inviteExpiresAt" = (now() AT TIME ZONE 'UTC') + interval '30 days' WHERE "inviteCode" IS NOT NULL;
