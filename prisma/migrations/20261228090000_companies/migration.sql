-- 회사(조직) 도입: 지금까지 앱 전체를 회사 하나로 보던 데이터를 회사 단위로 나눈다.
-- 기존 사용자가 있으면 회사를 하나 만들어 모두 그 구성원으로 넣고, 기존 관리자(isCompanyAdmin)는 그대로 둔다.
-- 연차 기준 · 회사 공유일 · 지급/사용 내역도 그 회사로 옮긴다. 사용자가 없으면 아무것도 만들지 않는다.

-- CreateTable
CREATE TABLE "Company" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "inviteCode" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Company_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "Company_inviteCode_key" ON "Company"("inviteCode");

INSERT INTO "Company" ("id", "name", "updatedAt")
SELECT 'c' || replace(gen_random_uuid()::text, '-', ''), '우리 회사', CURRENT_TIMESTAMP
WHERE EXISTS (SELECT 1 FROM "User");

-- 사용자 → 회사
ALTER TABLE "User" ADD COLUMN "companyId" TEXT;
UPDATE "User" SET "companyId" = (SELECT "id" FROM "Company" LIMIT 1);
-- 관리자가 아무도 없던 설치라면 가장 먼저 가입한 사람을 관리자로 (관리할 사람이 있어야 함)
UPDATE "User" SET "isCompanyAdmin" = true
WHERE NOT EXISTS (SELECT 1 FROM "User" WHERE "isCompanyAdmin")
  AND "id" = (SELECT "id" FROM "User" ORDER BY "createdAt" ASC, "id" ASC LIMIT 1);
CREATE INDEX "User_companyId_idx" ON "User"("companyId");

-- 회사 공유일
DROP INDEX "CompanyDay_startDate_idx";
ALTER TABLE "CompanyDay" ADD COLUMN "companyId" TEXT;
UPDATE "CompanyDay" SET "companyId" = (SELECT "id" FROM "Company" LIMIT 1);
DELETE FROM "CompanyDay" WHERE "companyId" IS NULL;
ALTER TABLE "CompanyDay" ALTER COLUMN "companyId" SET NOT NULL;
CREATE INDEX "CompanyDay_companyId_startDate_idx" ON "CompanyDay"("companyId", "startDate");

-- 연차 기준: 전역 한 줄(id 'default') → 회사별
ALTER TABLE "LeavePolicy" ADD COLUMN "companyId" TEXT, ALTER COLUMN "id" DROP DEFAULT;
UPDATE "LeavePolicy" SET "companyId" = (SELECT "id" FROM "Company" LIMIT 1);
DELETE FROM "LeavePolicy" WHERE "companyId" IS NULL;
ALTER TABLE "LeavePolicy" ALTER COLUMN "companyId" SET NOT NULL;
CREATE UNIQUE INDEX "LeavePolicy_companyId_key" ON "LeavePolicy"("companyId");

-- 연차 지급 · 사용 내역: 그 사람의 회사로
DROP INDEX "LeaveGrant_userId_expiresOn_idx";
DROP INDEX "LeaveGrant_userId_autoKey_key";
ALTER TABLE "LeaveGrant" ADD COLUMN "companyId" TEXT, ADD COLUMN "archivedAt" TIMESTAMP(3);
UPDATE "LeaveGrant" g SET "companyId" = u."companyId" FROM "User" u WHERE u."id" = g."userId";
DELETE FROM "LeaveGrant" WHERE "companyId" IS NULL;
ALTER TABLE "LeaveGrant" ALTER COLUMN "companyId" SET NOT NULL;
CREATE INDEX "LeaveGrant_userId_companyId_expiresOn_idx" ON "LeaveGrant"("userId", "companyId", "expiresOn");
CREATE UNIQUE INDEX "LeaveGrant_userId_companyId_autoKey_key" ON "LeaveGrant"("userId", "companyId", "autoKey");

DROP INDEX "LeaveUsage_userId_startDate_idx";
ALTER TABLE "LeaveUsage" ADD COLUMN "companyId" TEXT, ADD COLUMN "archivedAt" TIMESTAMP(3);
UPDATE "LeaveUsage" x SET "companyId" = u."companyId" FROM "User" u WHERE u."id" = x."userId";
DELETE FROM "LeaveUsage" WHERE "companyId" IS NULL;
ALTER TABLE "LeaveUsage" ALTER COLUMN "companyId" SET NOT NULL;
CREATE INDEX "LeaveUsage_userId_companyId_startDate_idx" ON "LeaveUsage"("userId", "companyId", "startDate");

-- AddForeignKey
ALTER TABLE "User" ADD CONSTRAINT "User_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "CompanyDay" ADD CONSTRAINT "CompanyDay_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "LeavePolicy" ADD CONSTRAINT "LeavePolicy_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "LeaveGrant" ADD CONSTRAINT "LeaveGrant_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "LeaveUsage" ADD CONSTRAINT "LeaveUsage_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE CASCADE ON UPDATE CASCADE;
