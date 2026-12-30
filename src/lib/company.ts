/** 회사(조직) 구성원 규칙 (순수 함수) */

/** 초대 링크 코드: URL에 그대로 쓰는 영문·숫자 (혼동되는 0/O/1/l/I 제외) */
export const INVITE_ALPHABET = "23456789abcdefghijkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ";
export const INVITE_LENGTH = 12;
export const isInviteCode = (v: string) => new RegExp(`^[${INVITE_ALPHABET}]{${INVITE_LENGTH}}$`).test(v);

export function makeInviteCode(randomBytes: (n: number) => Uint8Array) {
  // 거부 샘플링으로 글자마다 고르게
  const limit = 256 - (256 % INVITE_ALPHABET.length);
  let out = "";
  while (out.length < INVITE_LENGTH) for (const b of randomBytes(INVITE_LENGTH)) if (b < limit && out.length < INVITE_LENGTH) out += INVITE_ALPHABET[b % INVITE_ALPHABET.length];
  return out;
}

/** 초대 링크를 쓸 수 있는 기간(일). 지나면 관리자가 새로 만든다 */
export const INVITE_DAYS = 30;
export const inviteExpiry = (now = new Date()) => new Date(now.getTime() + INVITE_DAYS * 86_400_000);
/** 지금 쓸 수 있는 초대 링크의 회사를 찾는 조건 (company.findUnique의 where) */
export const activeInvite = (code: string, now = new Date()) => ({ inviteCode: code, inviteExpiresAt: { gt: now } });

/**
 * 구성원이 회사를 떠날 수 있는지 (본인이 나가기, 관리자가 내보내기, 탈퇴 모두 같은 규칙).
 * 다른 구성원이 남는데 마지막 관리자가 빠지면 회사를 관리할 사람이 없으므로 막는다.
 */
export function leaveCompanyBlock(m: { isAdmin: boolean; adminCount: number; memberCount: number }) {
  if (m.isAdmin && m.adminCount <= 1 && m.memberCount > 1) return "다른 구성원을 회사 관리자로 지정한 뒤 나갈 수 있습니다.";
  return null;
}

/** 관리자 해제 가능 여부: 관리자는 최소 한 명 */
export const demoteBlock = (adminCountAfter: number) => (adminCountAfter < 1 ? "회사 관리자는 최소 한 명 있어야 합니다." : null);

/** 연차 기능을 쓰는지: 회사 소속이면 회사 설정(관리자가 정함), 아니면 본인 설정 */
export const isLeaveEnabled = (u: { companyId: string | null; leaveEnabled: boolean; company: { leaveEnabled: boolean } | null }) =>
  u.companyId && u.company ? u.company.leaveEnabled : u.leaveEnabled;

/** 로그인 뒤 돌아갈 수 있는 주소: 초대 링크만 (다른 주소로 보내는 열린 리디렉션 방지) */
export const isJoinPath = (v: string) => /^\/join\/[A-Za-z0-9]{1,40}$/.test(v);
