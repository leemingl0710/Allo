import { encode } from "next-auth/jwt";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  addSignedOut,
  hashSecret,
  isSessionCookie,
  reissuedSessionCookies,
  RENEWED_SESSION_COOKIE,
  restoredSessionCookie,
  sessionId,
  sessionToken,
  SIGNED_OUT_LIMIT,
  signedOutIds,
} from "@/lib/signed-out";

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

  it.each(["NEXTAUTH_SECRET", "AUTH_SECRET_1", "AUTH_SECRET_3"])("AUTH_SECRET 대신 %s만 있어도 읽는다", async (name) => {
    vi.stubEnv("AUTH_SECRET", undefined);
    vi.stubEnv(name, SECRET);
    expect(await sessionId(await cookie({ uid: "u", sid: "s3" }))).toBe("s3");
  });

  it("비밀값이 없어도 오류를 내지 않는다", async () => {
    vi.stubEnv("AUTH_SECRET", undefined);
    expect(await sessionId(await cookie({ uid: "u", sid: "s4" }))).toBeNull();
  });

  it("세션이 없거나 풀 수 없으면 null", async () => {
    expect(await sessionId(new Headers())).toBeNull();
    expect(await sessionId(new Headers({ cookie: `${NAME}=broken` }))).toBeNull();
  });
});

describe("비밀번호를 바꾼 기기의 세션 되돌리기", () => {
  beforeEach(() => vi.stubEnv("AUTH_SECRET", SECRET));
  afterEach(() => vi.unstubAllEnvs());

  it.each([NAME, `__Secure-${NAME}`])("예전 세션으로 덮어쓰였으면 새로 발급한 세션을 되돌린다 (%s)", async (name) => {
    const old = await cookie({ uid: "u", sid: "s1", sv: 1 }, name);
    const [session, renewed] = await reissuedSessionCookies(old, 2);
    expect([session.name, renewed.name]).toEqual([name, RENEWED_SESSION_COOKIE]);
    const restored = await restoredSessionCookie(old, renewed.value);
    expect(restored).toMatchObject({ name, options: session.options });
    const read = (c: { value: string }) => sessionToken(new Headers({ cookie: `${name}=${c.value}` }));
    expect(await read(restored!)).toMatchObject({ uid: "u", sv: 2, sid: (await read(session))!.sid });
  });

  it("같거나 더 새로운 세션, 다른 사용자의 세션, 세션이 없는 요청은 그대로 둔다", async () => {
    const [, renewed] = await reissuedSessionCookies(await cookie({ uid: "u", sid: "s1", sv: 1 }), 2);
    for (const token of [{ uid: "u", sv: 2 }, { uid: "u", sv: 3 }, { uid: "other", sv: 1 }])
      expect(await restoredSessionCookie(await cookie(token), renewed.value)).toBeNull();
    expect(await restoredSessionCookie(new Headers(), renewed.value)).toBeNull();
  });

  it("쿠키가 없거나 풀 수 없으면 되돌리지 않는다", async () => {
    const old = await cookie({ uid: "u", sid: "s1", sv: 1 });
    const forged = await encode({ token: { uid: "u", sv: 2 }, secret: "other-secret", salt: RENEWED_SESSION_COOKIE });
    for (const value of [undefined, "broken", forged]) expect(await restoredSessionCookie(old, value)).toBeNull();
  });
});

describe("hashSecret", () => {
  afterEach(() => vi.unstubAllEnvs());

  it("AUTH_SECRET을 가장 먼저 쓰고, 없으면 Auth.js가 쓰는 다른 이름의 값을 쓴다", () => {
    vi.stubEnv("AUTH_SECRET", "main");
    vi.stubEnv("NEXTAUTH_SECRET", "old");
    vi.stubEnv("AUTH_SECRET_1", "rotated");
    expect(hashSecret()).toBe("main");
    vi.stubEnv("AUTH_SECRET", undefined);
    expect(hashSecret()).toBe("old");
    vi.stubEnv("NEXTAUTH_SECRET", undefined);
    expect(hashSecret()).toBe("rotated");
  });

  it.each([undefined, ""])("비밀값이 없으면(%s) 오류를 낸다", (value) => {
    vi.stubEnv("AUTH_SECRET", value);
    vi.stubEnv("NEXTAUTH_SECRET", undefined);
    expect(() => hashSecret()).toThrow(/AUTH_SECRET/);
  });
});

describe("로그아웃한 세션 목록", () => {
  it("최근 것부터 정해진 수만 남기고 오래된 것부터 버린다", () => {
    const ids = Array.from({ length: SIGNED_OUT_LIMIT + 2 }, () => crypto.randomUUID());
    const value = ids.reduce<string | undefined>(addSignedOut, undefined);
    expect(signedOutIds(value)).toEqual(ids.slice(2).reverse());
    expect(encodeURIComponent(value!).length).toBeLessThan(200);
  });

  it("같은 세션은 한 번만 적고, 하나만 적던 예전 값도 읽는다", () => {
    expect(addSignedOut("a.b", "b")).toBe("b.a");
    expect(addSignedOut("legacy:u", "a")).toBe("a.legacy:u");
    expect(signedOutIds(undefined)).toEqual([]);
    expect(signedOutIds("")).toEqual([]);
  });
});

it("세션 쿠키 이름만 고른다", () => {
  for (const n of [NAME, `${NAME}.0`, `__Secure-${NAME}`, `__Secure-${NAME}.1`]) expect(isSessionCookie(n)).toBe(true);
  for (const n of ["authjs.csrf-token", "allo.signed-out", `x${NAME}`]) expect(isSessionCookie(n)).toBe(false);
});
