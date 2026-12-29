import { describe, expect, it } from "vitest";
import { dropSessionRefresh, keepSessionRefresh } from "@/lib/session-cookie";

describe("keepSessionRefresh", () => {
  it("화면을 여는 요청에서만 세션을 연장한다", () => {
    expect(keepSessionRefresh("/today", "text/html,application/xhtml+xml,*/*;q=0.8")).toBe(true);
    expect(keepSessionRefresh("/today", "*/*")).toBe(false);
    expect(keepSessionRefresh("/today", "text/x-component")).toBe(false);
    expect(keepSessionRefresh("/today", null)).toBe(false);
  });

  it("로그아웃에서는 연장하지 않는다", () => {
    expect(keepSessionRefresh("/logout", "text/html")).toBe(false);
  });
});

describe("dropSessionRefresh", () => {
  it("세션 쿠키를 심는 것만 빼고 다른 쿠키와 삭제는 남긴다", () => {
    const h = new Headers({ location: "/login" });
    const keep = ["authjs.callback-url=x; Path=/", "authjs.session-token=; Path=/; Max-Age=0"];
    for (const c of [
      "authjs.session-token=jwt; Path=/",
      "__Secure-authjs.session-token=jwt; Path=/; Secure",
      "__Secure-authjs.session-token.0=jwt; Path=/; Secure",
      ...keep,
    ])
      h.append("set-cookie", c);
    dropSessionRefresh(h);
    expect(h.getSetCookie()).toEqual(keep);
    expect(h.get("location")).toBe("/login");
  });
});
