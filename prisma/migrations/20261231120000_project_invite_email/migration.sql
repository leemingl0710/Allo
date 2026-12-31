-- 초대할 때 입력한 이메일을 초대에 남긴다. 이미 있는 초대는 받은 사람의 지금 이메일로 채운다
-- AlterTable
ALTER TABLE "ProjectInvite" ADD COLUMN     "email" TEXT;

UPDATE "ProjectInvite" i SET "email" = u."email" FROM "User" u WHERE i."inviteeId" = u."id";
