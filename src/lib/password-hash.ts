import { hash, parseOptions, verify } from "@node-rs/argon2";
import bcrypt from "bcryptjs";

/**
 * 비밀번호 해시. 새로 만드는 해시는 모두 argon2id이고, 예전에 bcrypt로 저장한 해시도 확인할 수 있다.
 * 네이티브 모듈을 쓰므로 미들웨어(Edge)에서 불러오는 코드(auth.config.ts 등)에서는 쓰지 않는다.
 */

/** OWASP가 권하는 argon2id 최소값: 메모리 19MiB, 반복 2회, 병렬 1 */
const ARGON2 = { algorithm: 2 /* Argon2id */, memoryCost: 19456, timeCost: 2, parallelism: 1 };

/**
 * 저장된 해시가 그 방식이 아닐 때 대신 비교하는 해시. 어떤 비밀번호인지는 아무도 모르고, 비용은 실제 해시와 같다.
 * ARGON2를 바꾸면 DUMMY_ARGON2도 같은 비용으로 새로 만든다.
 */
const DUMMY_ARGON2 = "$argon2id$v=19$m=19456,t=2,p=1$DnHF+Hxm/p4sFPPFJac5rA$gE2U+gdSRKhsb/xtBipqz01HBj6Q0c8GI95uMxQcJj0";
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
 * 비밀번호가 저장된 해시와 맞는지 본다. 계정이 없으면 stored에 null을 넘긴다.
 * 걸린 시간으로 계정이 있는지, 어떤 방식의 해시인지 알 수 없게 언제나 argon2id와 bcrypt를 한 번씩 함께 확인한다.
 * needsRehash는 지금 기준보다 약한 해시라 새로 만들어 저장해야 하는지. 모르는 형식의 해시는 언제나 틀렸다고 답한다.
 */
export async function verifyPassword(plain: string, stored: string | null): Promise<{ ok: boolean; needsRehash: boolean }> {
  const cost = stored === null ? null : argon2idCost(stored);
  const argon2Hash = cost ? stored : null;
  const bcryptHash = stored !== null && isBcrypt(stored) ? stored : null;
  const [argon2Ok, bcryptOk] = await Promise.all([
    verify(argon2Hash ?? DUMMY_ARGON2, plain),
    bcrypt.compare(plain, bcryptHash ?? DUMMY_BCRYPT),
  ]);
  if (cost) return { ok: argon2Ok, needsRehash: cost.memoryCost < ARGON2.memoryCost || cost.timeCost < ARGON2.timeCost };
  // bcrypt는 앞 72바이트만 비교한다. 그만큼 긴 비밀번호는 뒤를 잘못 써도 맞다고 나오므로, 입력한 값으로 새 해시를 만들면 안 된다
  const wholeCompared = Buffer.byteLength(plain) < 72;
  return { ok: bcryptHash !== null && bcryptOk, needsRehash: bcryptHash !== null && wholeCompared };
}
