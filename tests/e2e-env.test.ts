import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it } from "vitest";
import { testEnv } from "../e2e/env";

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

it("파일이 없으면 빈 값", () => {
  expect(testEnv(join(dir, "none"), {} as NodeJS.ProcessEnv)).toEqual({});
});
