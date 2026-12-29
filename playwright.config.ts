import { defineConfig } from "@playwright/test";
import { existsSync, readFileSync } from "node:fs";
import { parseEnv } from "node:util";

const port = process.env.E2E_PORT ?? "3000";
const localURL = `http://localhost:${port}`;

/**
 * 테스트 서버에 넘길 환경 변수. `next start`는 .env보다 .env.production.local·.env.local을 먼저 읽어서,
 * 그 파일에 운영용(또는 자리표시) DB 주소가 있으면 테스트가 엉뚱한 DB에 붙는다.
 * 프로세스 환경 변수는 어떤 env 파일보다 우선하므로, .env 값을 직접 넘겨 e2e/db.ts와 같은 DB를 쓰게 한다.
 * 셸에서 지정한 값이 있으면 그 값을 쓴다.
 */
function serverEnv() {
  const file = existsSync(".env") ? parseEnv(readFileSync(".env", "utf8")) : {};
  const env: Record<string, string> = {};
  for (const [k, v] of Object.entries(file)) if (v !== undefined) env[k] = process.env[k] ?? v;
  return {
    ...env,
    // 프로덕션 모드에서도 인증 메일을 개발용 메일함(.mail-outbox)에 남겨 E2E가 번호를 읽게 한다.
    // 메일 설정이 어느 env 파일에 있든 테스트가 실제 메일을 보내지 않도록 비운다.
    ALLOW_DEV_OUTBOX: "true",
    GMAIL_USER: "",
    GMAIL_APP_PASSWORD: "",
    RESEND_API_KEY: "",
  };
}

export default defineConfig({
  testDir: "e2e",
  timeout: 60_000,
  fullyParallel: false,
  workers: 1,
  use: { baseURL: process.env.E2E_BASE_URL ?? localURL, locale: "ko-KR", timezoneId: "Asia/Seoul" },
  webServer: process.env.E2E_BASE_URL
    ? undefined
    : {
        command: `npm run start -- -p ${port}`,
        url: `${localURL}/login`,
        reuseExistingServer: true,
        timeout: 120_000,
        env: serverEnv(),
      },
});
