import { PrismaClient } from "@prisma/client";
import { existsSync } from "node:fs";

/**
 * 화면으로 만들 수 없는 전제 조건만 DB에서 직접 맞춘다 (예: 회사 관리자 지정은 기존 관리자만 할 수 있음).
 * 앱과 같은 .env의 DATABASE_URL을 쓴다.
 */
if (!process.env.DATABASE_URL && existsSync(".env")) process.loadEnvFile(".env");
export const db = new PrismaClient();

export async function makeCompanyAdmin(email: string) {
  await db.user.update({ where: { email }, data: { isCompanyAdmin: true } });
}
