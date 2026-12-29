import { describe, expect, it } from "vitest";
import { randomBytes } from "node:crypto";
import { demoteBlock, INVITE_ALPHABET, INVITE_LENGTH, isInviteCode, isJoinPath, isLeaveEnabled, leaveCompanyBlock, makeInviteCode } from "@/lib/company";
import { dateOnlySchema, signupSchema } from "@/lib/validators";

describe("연차 기능 사용 여부", () => {
  it("개인 계정은 본인 설정을 따른다", () => {
    expect(isLeaveEnabled({ companyId: null, company: null, leaveEnabled: true })).toBe(true);
    expect(isLeaveEnabled({ companyId: null, company: null, leaveEnabled: false })).toBe(false);
  });
  it("회사 구성원은 본인 설정과 상관없이 회사 설정을 따른다", () => {
    for (const leaveEnabled of [true, false]) {
      expect(isLeaveEnabled({ companyId: "c", company: { leaveEnabled: true }, leaveEnabled })).toBe(true);
      expect(isLeaveEnabled({ companyId: "c", company: { leaveEnabled: false }, leaveEnabled })).toBe(false);
    }
  });
});

describe("초대 코드", () => {
  it("정해진 길이와 글자로 만든다", () => {
    for (let i = 0; i < 50; i++) {
      const code = makeInviteCode((n) => randomBytes(n));
      expect(code).toHaveLength(INVITE_LENGTH);
      expect(isInviteCode(code)).toBe(true);
    }
  });
  it("편향을 피하려고 범위 밖 바이트는 버린다", () => {
    const limit = 256 - (256 % INVITE_ALPHABET.length);
    let calls = 0;
    // 첫 호출은 모두 버릴 바이트, 다음 호출은 0 → 첫 글자만 계속
    const code = makeInviteCode((n) => new Uint8Array(n).fill(calls++ === 0 ? limit : 0));
    expect(code).toBe(INVITE_ALPHABET[0].repeat(INVITE_LENGTH));
    expect(calls).toBe(2);
  });
  it("헷갈리는 글자 · 다른 길이 · 경로 문자는 코드가 아니다", () => {
    expect(isInviteCode("O0l1I0O0l1I0")).toBe(false);
    expect(isInviteCode("abc")).toBe(false);
    expect(isInviteCode("../../etc/pa")).toBe(false);
  });
  it("로그인 뒤에는 초대 링크로만 돌아간다", () => {
    expect(isJoinPath("/join/abcDEF234567")).toBe(true);
    expect(isJoinPath("https://evil.example/join/abc")).toBe(false);
    expect(isJoinPath("//evil.example/join/abc")).toBe(false);
    expect(isJoinPath("/settings")).toBe(false);
    expect(isJoinPath("/join/abc/../../settings")).toBe(false);
  });
});

describe("회사 나가기 규칙", () => {
  it("다른 구성원이 남으면 마지막 관리자는 나갈 수 없다", () => {
    expect(leaveCompanyBlock({ isAdmin: true, adminCount: 1, memberCount: 3 })).toMatch(/관리자로 지정한 뒤/);
  });
  it("혼자 남은 관리자, 관리자가 둘 이상, 일반 구성원은 나갈 수 있다", () => {
    expect(leaveCompanyBlock({ isAdmin: true, adminCount: 1, memberCount: 1 })).toBeNull();
    expect(leaveCompanyBlock({ isAdmin: true, adminCount: 2, memberCount: 3 })).toBeNull();
    expect(leaveCompanyBlock({ isAdmin: false, adminCount: 1, memberCount: 3 })).toBeNull();
  });
  it("관리자는 최소 한 명", () => {
    expect(demoteBlock(0)).toMatch(/최소 한 명/);
    expect(demoteBlock(1)).toBeNull();
  });
});

describe("가입 유형", () => {
  const base = {
    username: "tester1",
    name: "테스터",
    email: "t@example.com",
    password: "password123!",
    passwordConfirm: "password123!",
    code: "123456",
  };
  it("기본은 개인", () => {
    const r = signupSchema.parse(base);
    expect(r.accountType).toBe("PERSONAL");
  });
  it("회사로 가입하려면 회사 이름이 필요하다", () => {
    const r = signupSchema.safeParse({ ...base, accountType: "COMPANY", companyName: "  " });
    expect(r.success).toBe(false);
    expect(r.error?.issues[0].message).toBe("회사 이름을 입력하세요.");
    expect(signupSchema.parse({ ...base, accountType: "COMPANY", companyName: " 알로 " }).companyName).toBe("알로");
  });
  it("초대 링크로 가입하면서 새 회사를 만들 수는 없다", () => {
    expect(signupSchema.safeParse({ ...base, accountType: "COMPANY", companyName: "알로", invite: "abcDEF234567" }).success).toBe(false);
    expect(signupSchema.safeParse({ ...base, invite: "abcDEF234567" }).success).toBe(true);
  });
});

describe("날짜 검증 (dateOnlySchema)", () => {
  it("연도를 1900~2100년으로 제한한다", () => {
    expect(dateOnlySchema.safeParse("2026-03-01").success).toBe(true);
    expect(dateOnlySchema.safeParse("0026-03-01").success).toBe(false);
    expect(dateOnlySchema.safeParse("2200-01-01").success).toBe(false);
    expect(dateOnlySchema.safeParse("2026-02-30").success).toBe(false);
  });
});
