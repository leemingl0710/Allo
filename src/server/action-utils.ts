import "server-only";
import { Prisma } from "@prisma/client";
import { ZodError } from "zod";
import { ForbiddenError } from "@/lib/authz";
import { errorLabel } from "@/lib/error-label";
import { VerificationError } from "@/lib/verification";

export type ActionResult<T = undefined> = { ok: true; data?: T } | { ok: false; error: string };

export class UserError extends Error {}

/**
 * 동시에 실행된 트랜잭션끼리 부딪혔는지: 직렬화 충돌(P2034), 또는 Prisma가 코드를 붙이지 않는 PostgreSQL 교착 상태(40P01).
 * 직접 쓴 SQL($queryRaw)에서 나면 P2010에 PostgreSQL 코드가 담긴다.
 */
export const isWriteConflict = (e: unknown) =>
  e instanceof Prisma.PrismaClientKnownRequestError
    ? e.code === "P2034" || (e.code === "P2010" && ["40001", "40P01"].includes(String(e.meta?.code)))
    : e instanceof Prisma.PrismaClientUnknownRequestError && e.message.includes("40P01");

/** requireUser가 끝난 세션을 정리하러 /logout으로 보내는 이동인지 */
const isEndedSession = (e: unknown) =>
  !!e && typeof e === "object" && "digest" in e && /^NEXT_REDIRECT;[^;]*;\/logout;/.test(String(e.digest));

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
    if (isWriteConflict(e))
      return { ok: false, error: "다른 요청과 동시에 처리되어 저장하지 못했습니다. 잠시 뒤 다시 시도해 주세요." };
    // 다른 기기에서 끝낸 세션이면 화면을 옮기지 않고 알린다: 쓰던 내용이 사라지지 않게. 다음에 화면을 열 때 로그인으로 간다
    if (isEndedSession(e)) return { ok: false, error: "로그아웃된 세션입니다. 쓰던 내용을 복사해 두고 다시 로그인해 주세요." };
    // next/navigation redirect 등은 다시 던진다
    if (e && typeof e === "object" && "digest" in e) throw e;
    console.error("서버 액션 오류", errorLabel(e));
    return { ok: false, error: "처리 중 오류가 발생했습니다." };
  }
}
