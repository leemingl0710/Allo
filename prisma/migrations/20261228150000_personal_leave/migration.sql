-- 개인 계정 연차: 회사가 없어도 연차 기준·지급·사용을 본인 것으로 둔다 (companyId NULL)

-- 지금 소속이 아닌 회사의 기록이 보관되지 않은 채 남아 있으면 먼저 보관한다 (새 고유 키가 겹치지 않게)
UPDATE "LeaveGrant" g
SET "archivedAt" = now(), "autoKey" = 'archived:' || g."id" || ':' || g."autoKey"
FROM "User" u
WHERE g."userId" = u."id" AND g."archivedAt" IS NULL
  AND u."companyId" IS DISTINCT FROM g."companyId";

UPDATE "LeaveUsage" l
SET "archivedAt" = now()
FROM "User" u
WHERE l."userId" = u."id" AND l."archivedAt" IS NULL
  AND u."companyId" IS DISTINCT FROM l."companyId";

-- DropIndex
DROP INDEX "LeaveGrant_userId_companyId_autoKey_key";

-- AlterTable
ALTER TABLE "LeaveGrant" ALTER COLUMN "companyId" DROP NOT NULL;

-- AlterTable
ALTER TABLE "LeavePolicy" ADD COLUMN "userId" TEXT,
ALTER COLUMN "companyId" DROP NOT NULL;

-- 회사 기준 또는 개인 기준, 둘 중 하나만
ALTER TABLE "LeavePolicy" ADD CONSTRAINT "LeavePolicy_owner_check"
  CHECK (("companyId" IS NULL) <> ("userId" IS NULL));

-- AlterTable
ALTER TABLE "LeaveUsage" ALTER COLUMN "companyId" DROP NOT NULL;

-- CreateIndex
CREATE UNIQUE INDEX "LeaveGrant_userId_autoKey_key" ON "LeaveGrant"("userId", "autoKey");

-- CreateIndex
CREATE UNIQUE INDEX "LeavePolicy_userId_key" ON "LeavePolicy"("userId");

-- AddForeignKey
ALTER TABLE "LeavePolicy" ADD CONSTRAINT "LeavePolicy_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
