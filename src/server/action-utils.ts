import "server-only";
import { Prisma } from "@prisma/client";
import { ZodError } from "zod";
import { ForbiddenError } from "@/lib/authz";
import { VerificationError } from "@/lib/verification";

export type ActionResult<T = undefined> = { ok: true; data?: T } | { ok: false; error: string };

export class UserError extends Error {}

/** 서버 액션 공통 에러 처리: 사용자에게 보여줄 메시지로 변환 */
export async function run<T>(fn: () => Promise<T>): Promise<ActionResult<T>> {
  try {
    const data = await fn();
    return { ok: true, data };
  } catch (e) {
    if (e instanceof ZodError) return { ok: false, error: e.issues[0]?.message ?? "입력값을 확인하세요." };
    if (e instanceof ForbiddenError || e instanceof UserError || e instanceof VerificationError)
      return { ok: false, error: e.message };
    // Serializable 트랜잭션이 동시 요청과 부딪힌 경우 (관리자 지정 · 회사 나가기 · 탈퇴 등)
    if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2034")
      return { ok: false, error: "다른 요청과 동시에 처리되어 저장하지 못했습니다. 잠시 뒤 다시 시도해 주세요." };
    // next/navigation redirect 등은 다시 던진다
    if (e && typeof e === "object" && "digest" in e) throw e;
    console.error(e);
    return { ok: false, error: "처리 중 오류가 발생했습니다." };
  }
}
