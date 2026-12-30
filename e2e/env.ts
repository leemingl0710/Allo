import { parse } from "dotenv";
import { expand } from "dotenv-expand";
import { existsSync, readFileSync } from "node:fs";

/**
 * .env의 값을 Next.js와 같은 방식(${VAR} 참조, \$ 이스케이프)으로 풀어 돌려준다. 셸에서 지정한 값이 있으면 그 값을 쓴다.
 * 테스트 서버(playwright.config.ts)와 e2e/db.ts가 같은 값을 쓰도록 여기서만 읽는다.
 */
export function testEnv(file = ".env", shell: NodeJS.ProcessEnv = process.env): Record<string, string> {
  if (!existsSync(file)) return {};
  const parsed = parse(readFileSync(file));
  const keys = Object.keys(parsed);
  // processEnv에 사본을 넘겨 이 프로세스의 환경 변수는 바꾸지 않는다
  const expanded = expand({ parsed, processEnv: { ...shell } as Record<string, string> }).parsed ?? {};
  return Object.fromEntries(keys.map((k) => [k, shell[k] ?? expanded[k]]));
}
