-- 프로젝트를 이미 떠난 사람이 만든 프로젝트 자료의 작성자를 그 프로젝트 소유자로 옮긴다 (한 번만).
-- 이제부터는 나가거나 내보낼 때 앱이 옮긴다 (src/server/authorship.ts). 지우는 줄은 없다.
-- 할 일은 넘겨받은 것임을 표시해 둔다. 마감 알림을 새 작성자 한 명이 아니라 멤버 전체에게 보내기 위해서다.
ALTER TABLE "Todo" ADD COLUMN "handedOver" BOOLEAN NOT NULL DEFAULT false;

UPDATE "Event" i SET "ownerId" = p."ownerId" FROM "Project" p
WHERE i."projectId" = p."id" AND i."ownerId" <> p."ownerId"
  AND NOT EXISTS (SELECT 1 FROM "ProjectMember" m WHERE m."projectId" = p."id" AND m."userId" = i."ownerId");

UPDATE "Memo" i SET "ownerId" = p."ownerId" FROM "Project" p
WHERE i."projectId" = p."id" AND i."ownerId" <> p."ownerId"
  AND NOT EXISTS (SELECT 1 FROM "ProjectMember" m WHERE m."projectId" = p."id" AND m."userId" = i."ownerId");

UPDATE "Todo" i SET "createdById" = p."ownerId", "handedOver" = true FROM "Project" p
WHERE i."projectId" = p."id" AND i."createdById" <> p."ownerId"
  AND NOT EXISTS (SELECT 1 FROM "ProjectMember" m WHERE m."projectId" = p."id" AND m."userId" = i."createdById");
