-- 회사(조직) 도입: 연차 기준 · 회사 공유일 · 지급/사용 내역을 회사 단위로 나눈다.
-- 기존 사용자는 서로 모르는 사람일 수 있으므로 한 회사로 묶지 않고 모두 개인 계정(companyId NULL)으로 둔다.
-- 회사가 없으니 회사 관리자 표시와 입사일도 지우고, 회사에 속하지 않는 연차 기준 · 공유일 · 지급/사용 내역은 지운다.
-- (입사일을 남기면 나중에 다른 회사에 합류할 때 그 회사가 입력하지 않은 입사일로 연차가 지급된다)
-- 회사가 필요하면 회사로 새로 가입하고 초대 링크로 구성원을 모은다.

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

-- 사용자 → 회사: 기존 사용자는 모두 개인 계정
ALTER TABLE "User" ADD COLUMN "companyId" TEXT;
UPDATE "User" SET "isCompanyAdmin" = false, "hireDate" = NULL;
CREATE INDEX "User_companyId_idx" ON "User"("companyId");

-- 회사 공유일
DROP INDEX "CompanyDay_startDate_idx";
ALTER TABLE "CompanyDay" ADD COLUMN "companyId" TEXT;
DELETE FROM "CompanyDay";
ALTER TABLE "CompanyDay" ALTER COLUMN "companyId" SET NOT NULL;
CREATE INDEX "CompanyDay_companyId_startDate_idx" ON "CompanyDay"("companyId", "startDate");

-- 연차 기준: 전역 한 줄(id 'default') → 회사별
ALTER TABLE "LeavePolicy" ADD COLUMN "companyId" TEXT, ALTER COLUMN "id" DROP DEFAULT;
DELETE FROM "LeavePolicy";
ALTER TABLE "LeavePolicy" ALTER COLUMN "companyId" SET NOT NULL;
CREATE UNIQUE INDEX "LeavePolicy_companyId_key" ON "LeavePolicy"("companyId");

-- 연차 지급 · 사용 내역: 회사가 없으므로 지운다
DROP INDEX "LeaveGrant_userId_expiresOn_idx";
DROP INDEX "LeaveGrant_userId_autoKey_key";
ALTER TABLE "LeaveGrant" ADD COLUMN "companyId" TEXT, ADD COLUMN "archivedAt" TIMESTAMP(3);
DELETE FROM "LeaveGrant";
ALTER TABLE "LeaveGrant" ALTER COLUMN "companyId" SET NOT NULL;
CREATE INDEX "LeaveGrant_userId_companyId_expiresOn_idx" ON "LeaveGrant"("userId", "companyId", "expiresOn");
CREATE UNIQUE INDEX "LeaveGrant_userId_companyId_autoKey_key" ON "LeaveGrant"("userId", "companyId", "autoKey");

DROP INDEX "LeaveUsage_userId_startDate_idx";
ALTER TABLE "LeaveUsage" ADD COLUMN "companyId" TEXT, ADD COLUMN "archivedAt" TIMESTAMP(3);
DELETE FROM "LeaveUsage";
ALTER TABLE "LeaveUsage" ALTER COLUMN "companyId" SET NOT NULL;
CREATE INDEX "LeaveUsage_userId_companyId_startDate_idx" ON "LeaveUsage"("userId", "companyId", "startDate");

-- AddForeignKey
ALTER TABLE "User" ADD CONSTRAINT "User_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "CompanyDay" ADD CONSTRAINT "CompanyDay_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "LeavePolicy" ADD CONSTRAINT "LeavePolicy_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "LeaveGrant" ADD CONSTRAINT "LeaveGrant_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "LeaveUsage" ADD CONSTRAINT "LeaveUsage_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE CASCADE ON UPDATE CASCADE;
