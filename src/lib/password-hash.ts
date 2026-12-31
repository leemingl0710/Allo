import { hash, parseOptions, verify } from "@node-rs/argon2";
import bcrypt from "bcryptjs";

/**
 * 비밀번호 해시. 새로 만드는 해시는 모두 argon2id이고, 예전에 bcrypt로 저장한 해시도 확인할 수 있다.
 * 네이티브 모듈을 쓰므로 미들웨어(Edge)에서 불러오는 코드(auth.config.ts 등)에서는 쓰지 않는다.
 */

/** OWASP가 권하는 argon2id 최소값: 메모리 19MiB, 반복 2회, 병렬 1 */
const ARGON2 = { algorithm: 2 /* Argon2id */, memoryCost: 19456, timeCost: 2, parallelism: 1 };

/** 계정이 없을 때 대신 비교하는 해시. 어떤 비밀번호인지는 아무도 모른다 */
const DUMMY_BCRYPT = "$2b$10$On6VUE9LQSUGv5sNckojuuk8bq02MQpRVvMr2r5eGu0gx2kcRKcIq";

const isBcrypt = (stored: string) => /^\$2[aby]\$\d{2}\$[./A-Za-z0-9]{53}$/.test(stored);

/** argon2id 해시에 적힌 비용. argon2id가 아니거나 읽을 수 없으면 null */
function argon2idCost(stored: string) {
  if (!stored.startsWith("$argon2id$")) return null;
  try {
    return parseOptions(stored);
  } catch {
    return null;
  }
}

export const hashPassword = (plain: string) => hash(plain, ARGON2);

/**
 * 비밀번호가 저장된 해시와 맞는지 본다. 계정이 없으면 stored에 null을 넘긴다: 해시를 확인하는 일은 똑같이 하고 틀렸다고 답한다.
 * needsRehash는 지금 기준보다 약한 해시라 새로 만들어 저장해야 하는지. 모르는 형식의 해시는 언제나 틀렸다고 답한다.
 */
export async function verifyPassword(plain: string, stored: string | null): Promise<{ ok: boolean; needsRehash: boolean }> {
  const cost = stored === null ? null : argon2idCost(stored);
  if (stored !== null && cost) {
    return { ok: await verify(stored, plain), needsRehash: cost.memoryCost < ARGON2.memoryCost || cost.timeCost < ARGON2.timeCost };
  }
  const known = stored !== null && isBcrypt(stored);
  const ok = await bcrypt.compare(plain, known ? stored : DUMMY_BCRYPT);
  return { ok: known && ok, needsRehash: known };
}
