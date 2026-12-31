import { randomUUID } from "node:crypto";
import { decode, encode } from "next-auth/jwt";
import { authSecrets } from "@/lib/signed-out";

/**
 * 이 브라우저에서 로그인한 적 있는 계정을 적어 두는 쿠키 (서명·암호화한 값이라 꾸며 낼 수 없다).
 * 여기 적힌 계정으로 로그인할 때는 IP · 계정 제한 대신 이 기기만의 제한을 쓴다: 같은 IP나 다른 곳에서 쌓인 실패로 주인이 막히지 않게.
 * 로그아웃해도 남겨 둔다. 계정마다 User.sessionVersion을 함께 적어, 비밀번호를 바꾸거나 모든 기기에서 로그아웃하면 그 전에 적은 것은 쓰지 않는다.
 */
export const KNOWN_DEVICE_COOKIE = "allo.known-device";
/** 브라우저가 쿠키를 남겨 주는 가장 긴 기간(400일). 로그인할 때마다 다시 늘어난다 */
export const KNOWN_DEVICE_MAX_AGE = 400 * 24 * 60 * 60;
/** 기억할 계정 수 */
export const KNOWN_DEVICE_LIMIT = 5;

type Account = { id: string; sessionVersion: number };
export type KnownDevice = { id: string; accounts: Account[] };

const isAccount = (a: unknown): a is Account =>
  typeof a === "object" && a !== null && "id" in a && typeof a.id === "string" && "sessionVersion" in a && typeof a.sessionVersion === "number";

/** 쿠키에 적힌 기기. 없거나 풀 수 없으면 null */
export async function readKnownDevice(value: string | undefined): Promise<KnownDevice | null> {
  if (!value) return null;
  try {
    const token = await decode({ token: value, secret: authSecrets(), salt: KNOWN_DEVICE_COOKIE });
    if (typeof token?.did !== "string" || !Array.isArray(token.accounts)) return null;
    return { id: token.did, accounts: token.accounts.filter(isAccount) };
  } catch {
    return null; // 변조됐거나 기한이 지났거나 비밀값이 바뀌었다
  }
}

/** 그 계정의 지금 sessionVersion으로 로그인한 적 있는 기기면 기기 id, 아니면 undefined */
export function knownDeviceId(device: KnownDevice | null, user: Account | null) {
  return device?.accounts.some((a) => a.id === user?.id && a.sessionVersion === user.sessionVersion) ? device.id : undefined;
}

/** 방금 로그인한 계정을 맨 앞에 더한 쿠키 값. 기기 id는 그대로 두고, 계정이 넘치면 오래된 것부터 버린다 */
export function knownDeviceValue(device: KnownDevice | null, { id, sessionVersion }: Account) {
  const accounts = [{ id, sessionVersion }, ...(device?.accounts ?? []).filter((a) => a.id !== id)].slice(0, KNOWN_DEVICE_LIMIT);
  return encode({
    token: { did: device?.id ?? randomUUID(), accounts },
    secret: authSecrets(),
    salt: KNOWN_DEVICE_COOKIE,
    maxAge: KNOWN_DEVICE_MAX_AGE,
  });
}
