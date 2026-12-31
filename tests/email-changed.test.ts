import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/lib/db", () => ({ db: {} }));
const { emailChangedMail, maskEmail } = await import("@/lib/email-changed");

describe("이메일 변경 안내", () => {
  it("새 주소는 앞 두 글자와 도메인만 남긴다", () => {
    expect(maskEmail("hong.gildong@example.test")).toBe("ho***@example.test");
    expect(maskEmail("ab@example.test")).toBe("a***@example.test");
    expect(maskEmail("a@example.test")).toBe("***@example.test");
  });

  it("이전 주소로 보내고, 새 주소 전체는 적지 않는다", () => {
    const mail = emailChangedMail("old@example.test", "new.owner@example.test");
    expect(mail.to).toBe("old@example.test");
    for (const body of [mail.text, mail.html, mail.subject]) expect(body).not.toContain("new.owner");
    expect(mail.text).toContain("ne***@example.test");
  });

  it("주소에 든 특수문자를 HTML로 풀지 않는다", () => {
    expect(emailChangedMail("old@example.test", "&'x@example.test").html).not.toContain("&'***");
  });
});
