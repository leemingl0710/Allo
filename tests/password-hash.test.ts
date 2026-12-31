import { hash } from "@node-rs/argon2";
import bcrypt from "bcryptjs";
import { describe, expect, it } from "vitest";
import { hashPassword, verifyPassword } from "@/lib/password-hash";

const PW = "비밀번호a1!";

describe("비밀번호 해시", () => {
  it("새 해시는 OWASP 최소값의 argon2id이고, 맞는 비밀번호만 받는다", async () => {
    const stored = await hashPassword(PW);
    expect(stored).toMatch(/^\$argon2id\$v=19\$m=19456,t=2,p=1\$/);
    expect(await verifyPassword(PW, stored)).toEqual({ ok: true, needsRehash: false });
    expect(await verifyPassword("wrong", stored)).toEqual({ ok: false, needsRehash: false });
  });

  it.each(["$2a$", "$2b$", "$2y$"])("예전 bcrypt 해시(%s)도 확인하고, 새로 만들어야 한다고 알린다", async (prefix) => {
    const stored = (await bcrypt.hash(PW, 4)).replace(/^\$2b\$/, prefix);
    expect(await verifyPassword(PW, stored)).toEqual({ ok: true, needsRehash: true });
    expect((await verifyPassword("wrong", stored)).ok).toBe(false);
  });

  it.each([
    ["메모리가 적은", { memoryCost: 8192, timeCost: 2 }, true],
    ["반복이 적은", { memoryCost: 19456, timeCost: 1 }, true],
    ["더 강한", { memoryCost: 20480, timeCost: 3 }, false],
  ])("%s argon2id 해시", async (_, cost, needsRehash) => {
    expect(await verifyPassword(PW, await hash(PW, { ...cost, parallelism: 1 }))).toEqual({ ok: true, needsRehash });
  });

  it("계정이 없거나 모르는 형식이면 틀렸다고 답한다", async () => {
    const argon2i = await hash(PW, { algorithm: 1 });
    for (const stored of [null, "", "-", PW, "$2b$10$short", "$argon2id$v=19$broken", argon2i])
      expect(await verifyPassword(PW, stored)).toEqual({ ok: false, needsRehash: false });
  });
});
