-- 응답 뒤 인증 메일 발송 결과(보냄/실패)를 기록한다
ALTER TABLE "EmailVerification" ADD COLUMN "sentAt" TIMESTAMP(3),
ADD COLUMN "sendFailedAt" TIMESTAMP(3);
