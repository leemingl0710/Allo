import { PrismaClient } from "@prisma/client";
import { testEnv } from "./env";

/**
 * 화면으로 만들 수 없는 전제 조건만 DB에서 직접 맞춘다 (예: 지난 날짜의 연차 사용 내역).
 * 테스트 서버와 같은 DATABASE_URL을 쓴다.
 */
for (const [k, v] of Object.entries(testEnv())) process.env[k] ??= v;
export const db = new PrismaClient();
