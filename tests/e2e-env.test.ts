import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it } from "vitest";
import { escapeForNext, testEnv } from "../e2e/env";

let dir: string;
beforeEach(() => void (dir = mkdtempSync(join(tmpdir(), "allo-env-"))));
afterEach(() => rmSync(dir, { recursive: true, force: true }));
const load = (text: string, shell: Record<string, string> = {}) => {
  const file = join(dir, ".env");
  writeFileSync(file, text);
  return testEnv(file, shell as unknown as NodeJS.ProcessEnv);
};

it("${VAR} 참조와 \\$ 이스케이프를 푼다", () => {
  const env = load('DB_PASS=secret\nDATABASE_URL="postgresql://allo:${DB_PASS}@localhost/allo"\nRAW="pa\\$\\$word"\n');
  expect(env).toEqual({ DB_PASS: "secret", DATABASE_URL: "postgresql://allo:secret@localhost/allo", RAW: "pa$$word" });
});

it("셸에서 지정한 값은 빈 값이라도 그대로 쓰고, 참조에도 쓴다", () => {
  const env = load('NAME=a\nEMPTY=b\nURL="x-${NAME}"\n', { NAME: "shell", EMPTY: "" });
  expect(env).toEqual({ NAME: "shell", EMPTY: "", URL: "x-shell" });
});

it.each([[[]], [[".env.local"]], [[".env.production.local", ".env.local", ".env.production"]]])("Next.js 서버가 다시 풀어도 같은 값이 된다 (같은 이름이 있는 다른 파일: %j)", (others) => {
  const text = 'T_PASS=secret\nT_URL="postgresql://allo:${T_PASS}@localhost/allo"\nT_RAW="pa\\$\\$word"\nT_REF="x\\$T_PASS-${T_PASS}"\n';
  const env = load(text);
  for (const f of others) writeFileSync(join(dir, f), 'T_RAW="other"\nT_REF="other"\n');
  expect(env.T_RAW).toBe("pa$$word");
  expect(env.T_REF).toBe("x$T_PASS-secret");
  // @next/env는 처음 본 환경 변수를 기억하므로 서버처럼 새 프로세스에서 읽는다
  const script = `require("@next/env").loadEnvConfig(process.argv[1], false, { info() {}, error() {} });
    console.log(JSON.stringify(process.env));`;
  const out = execFileSync(process.execPath, ["-e", script, dir], {
    env: { ...process.env, ...escapeForNext(env, dir), NODE_ENV: "production" },
    encoding: "utf8",
  });
  expect(JSON.parse(out)).toMatchObject(env);
});

it("파일이 없으면 빈 값", () => {
  expect(testEnv(join(dir, "none"), {} as NodeJS.ProcessEnv)).toEqual({});
});
