-- CreateEnum
CREATE TYPE "CompanyDayKind" AS ENUM ('CLOSED', 'EVENT');

-- CreateEnum
CREATE TYPE "LeaveBasis" AS ENUM ('HIRE_DATE', 'FISCAL_YEAR');

-- CreateEnum
CREATE TYPE "LeaveGrantKind" AS ENUM ('MONTHLY', 'ANNUAL', 'PRORATED');

-- CreateEnum
CREATE TYPE "LeaveUsageStatus" AS ENUM ('USED', 'CANCELED');

-- CreateEnum
CREATE TYPE "LeaveUnit" AS ENUM ('FULL', 'AM_HALF', 'PM_HALF');

-- AlterTable
ALTER TABLE "User" ADD COLUMN     "hireDate" DATE,
ADD COLUMN     "isCompanyAdmin" BOOLEAN NOT NULL DEFAULT false;

-- CreateTable
CREATE TABLE "CompanyDay" (
    "id" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "kind" "CompanyDayKind" NOT NULL DEFAULT 'CLOSED',
    "startDate" DATE NOT NULL,
    "endDate" DATE NOT NULL,
    "description" TEXT NOT NULL DEFAULT '',
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "CompanyDay_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "LeavePolicy" (
    "id" TEXT NOT NULL DEFAULT 'default',
    "basis" "LeaveBasis" NOT NULL DEFAULT 'HIRE_DATE',
    "fiscalYearStartMonth" INTEGER NOT NULL DEFAULT 1,
    "baseDays" INTEGER NOT NULL DEFAULT 15,
    "incrementEveryYears" INTEGER NOT NULL DEFAULT 2,
    "incrementDays" INTEGER NOT NULL DEFAULT 1,
    "maxDays" INTEGER NOT NULL DEFAULT 25,
    "firstYearMonthly" BOOLEAN NOT NULL DEFAULT true,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "LeavePolicy_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "LeaveGrant" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "kind" "LeaveGrantKind" NOT NULL,
    "grantedOn" DATE NOT NULL,
    "expiresOn" DATE NOT NULL,
    "days" DOUBLE PRECISION NOT NULL,
    "note" TEXT NOT NULL DEFAULT '',
    "autoKey" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "LeaveGrant_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "LeaveUsage" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "startDate" DATE NOT NULL,
    "endDate" DATE NOT NULL,
    "unit" "LeaveUnit" NOT NULL DEFAULT 'FULL',
    "days" DOUBLE PRECISION NOT NULL,
    "status" "LeaveUsageStatus" NOT NULL DEFAULT 'USED',
    "reason" TEXT NOT NULL DEFAULT '',
    "canceledAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "LeaveUsage_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "CompanyDay_startDate_idx" ON "CompanyDay"("startDate");

-- CreateIndex
CREATE INDEX "LeaveGrant_userId_expiresOn_idx" ON "LeaveGrant"("userId", "expiresOn");

-- CreateIndex
CREATE UNIQUE INDEX "LeaveGrant_userId_autoKey_key" ON "LeaveGrant"("userId", "autoKey");

-- CreateIndex
CREATE INDEX "LeaveUsage_userId_startDate_idx" ON "LeaveUsage"("userId", "startDate");

-- AddForeignKey
ALTER TABLE "CompanyDay" ADD CONSTRAINT "CompanyDay_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LeaveGrant" ADD CONSTRAINT "LeaveGrant_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LeaveUsage" ADD CONSTRAINT "LeaveUsage_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;


-- 기존 설치: 가장 먼저 가입한 사용자를 회사 관리자로 지정 (관리자가 없으면 연차 기준을 바꿀 사람이 없음)
UPDATE "User" SET "isCompanyAdmin" = true
WHERE "id" = (SELECT "id" FROM "User" ORDER BY "createdAt" ASC, "id" ASC LIMIT 1);
