import { encode } from "next-auth/jwt";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { isSessionCookie, sessionId } from "@/lib/signed-out";

const SECRET = "test-secret";
const NAME = "authjs.session-token";
const cookie = async (token: Record<string, unknown>, name = NAME) =>
  new Headers({ cookie: `other=1; ${name}=${await encode({ token, secret: SECRET, salt: name })}` });

describe("sessionId", () => {
  beforeEach(() => vi.stubEnv("AUTH_SECRET", SECRET));
  afterEach(() => vi.unstubAllEnvs());

  it("연장해 쿠키가 바뀌어도 같은 세션이면 id가 같다", async () => {
    const [a, b] = [await cookie({ uid: "u", sid: "s1" }), await cookie({ uid: "u", sid: "s1" })];
    expect(a.get("cookie")).not.toBe(b.get("cookie"));
    expect(await sessionId(a)).toBe("s1");
    expect(await sessionId(b)).toBe("s1");
  });

  it("HTTPS용 쿠키 이름도 읽는다", async () => {
    expect(await sessionId(await cookie({ uid: "u", sid: "s2" }, `__Secure-${NAME}`))).toBe("s2");
  });

  it("sid가 없는 예전 세션은 사용자 id로 구분한다", async () => {
    expect(await sessionId(await cookie({ uid: "u" }))).toBe("legacy:u");
  });

  it("세션이 없거나 풀 수 없으면 null", async () => {
    expect(await sessionId(new Headers())).toBeNull();
    expect(await sessionId(new Headers({ cookie: `${NAME}=broken` }))).toBeNull();
  });
});

it("세션 쿠키 이름만 고른다", () => {
  for (const n of [NAME, `${NAME}.0`, `__Secure-${NAME}`, `__Secure-${NAME}.1`]) expect(isSessionCookie(n)).toBe(true);
  for (const n of ["authjs.csrf-token", "allo.signed-out", `x${NAME}`]) expect(isSessionCookie(n)).toBe(false);
});
