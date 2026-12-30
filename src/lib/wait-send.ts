import type { SendStatus } from "@/lib/verification";

/** 서버의 FAILED_RETRY_SEC(src/lib/verification.ts)와 맞춘다 */
export const FAILED_RETRY_SEC = 10;
/** 응답 뒤 발송이 실패했을 때 보여 주는 문구 (서버의 번호 확인도 같은 문구를 쓴다) */
export const SEND_FAILED_MESSAGE = "인증 메일을 보내지 못했습니다. 인증번호를 다시 요청해 주세요.";
/** 메일이 갔는지 알 수 없을 때 (본문을 보낸 뒤 응답이 없었거나, 기다려도 발송 결과가 나오지 않음) */
export const SEND_UNKNOWN_MESSAGE = "메일이 보내졌는지 확인하지 못했습니다. 메일이 오지 않았다면 잠시 후 다시 요청해 주세요.";
/** 요청한 인증번호의 기록이 없을 때 (같은 주소로 다시 요청해 이전 번호가 지워진 경우 등) */
export const SEND_MISSING_MESSAGE = "요청한 인증번호를 더 이상 쓸 수 없습니다. 인증번호를 다시 요청해 주세요.";

type StatusResult = { ok: true; data?: SendStatus } | { ok: false; error: string };

/**
 * 인증 메일은 응답 뒤에 보내므로, 발송 결과가 나올 때까지 잠깐씩 물어본다.
 * 서버의 발송 제한 시간(새 연결로 다시 보내기까지 약 40초)보다 조금 길게 기다리고,
 * 그사이 다른 주소로 바꾸는 등 결과가 필요 없어지면(isStale) 그만둔다.
 */
export async function waitForSend(
  check: () => Promise<StatusResult>,
  isStale: () => boolean,
  timeoutMs = 50_000,
): Promise<SendStatus | "stale"> {
  const until = Date.now() + timeoutMs;
  let delay = 600;
  while (Date.now() < until) {
    await new Promise((r) => setTimeout(r, delay));
    if (isStale()) return "stale";
    const res = await check().catch(() => null);
    if (isStale()) return "stale";
    if (res?.ok && res.data && res.data !== "pending") return res.data;
    delay = Math.min(delay * 1.5, 3000);
  }
  return "unknown";
}
