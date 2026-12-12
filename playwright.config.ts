import { defineConfig } from "@playwright/test";

export default defineConfig({
  testDir: "e2e",
  timeout: 60_000,
  fullyParallel: false,
  workers: 1,
  use: { baseURL: process.env.E2E_BASE_URL ?? "http://localhost:3000", locale: "ko-KR", timezoneId: "Asia/Seoul" },
  webServer: process.env.E2E_BASE_URL
    ? undefined
    : {
        command: "npm run start",
        url: "http://localhost:3000/login",
        reuseExistingServer: true,
        timeout: 120_000,
        // 프로덕션 모드에서도 인증 메일을 개발용 메일함(.mail-outbox)에 남겨 E2E가 번호를 읽게 한다
        env: { ALLOW_DEV_OUTBOX: "true" },
      },
});
