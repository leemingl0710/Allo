import { createHash, randomUUID } from "node:crypto";
import { isIP } from "node:net";
import type { Prisma } from "@prisma/client";
import { hashSecret } from "@/lib/signed-out";

const MIN = 60_000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;

type Window = { ms: number; max: number };

/** 인증 메일 요청 제한. 값은 여기서만 바꾼다 (기록은 DAY까지만 남으므로 창은 하루를 넘기지 않는다) */
export const MAIL_LIMITS = {
  /** 요청자 IP 하나. 회사 초대 링크로 한 사무실(같은 IP)에서 여럿이 함께 가입할 수 있어 사용자 제한보다 넉넉히 둔다 */
  ip: [{ ms: 10 * MIN, max: 10 }, { ms: DAY, max: 40 }],
  /** 로그인한 사용자 하나 (이메일 변경) */
  user: [{ ms: 10 * MIN, max: 5 }, { ms: DAY, max: 20 }],
  /** 서비스 전체 발송량: Gmail 하루 발송 한도(개인 계정 500통)를 넘기지 않게 한다 */
  total: [{ ms: HOUR, max: 60 }, { ms: DAY, max: 400 }],
} satisfies Record<string, Window[]>;

/**
 * 발송 실패 제한. 확실히 실패한 요청은 위의 횟수에서 빼 주는 대신 여기에 따로 센다: 실패하는 주소로 요청을 쏟아붓지 못하게.
 * 메일 장애가 풀린 뒤 오래 막히지 않도록 요청 제한보다 넉넉히 두고, 하루 단위로는 세지 않는다.
 */
export const MAIL_FAILURE_LIMITS = {
  ip: [{ ms: 10 * MIN, max: 20 }, { ms: HOUR, max: 60 }],
  user: [{ ms: 10 * MIN, max: 10 }, { ms: HOUR, max: 30 }],
  /** 받는 주소 하나. 요청자를 가리지 않고 세므로, 남이 채워도 주소 주인이 오래 막히지 않게 짧은 창만 둔다 */
  email: [{ ms: 10 * MIN, max: 10 }],
  /** 서비스 전체 (한 시간에 600번꼴). 보내는 쪽 문제로 실패한 것만 센다. 장애가 끝난 뒤 모두가 오래 막히지 않게 넉넉히, 짧은 창으로만 둔다 */
  total: [{ ms: 10 * MIN, max: 100 }],
} satisfies Record<string, Window[]>;

/**
 * 비밀번호 확인 · 아이디 중복 확인 제한. 비밀번호는 틀린 횟수만 센다 (맞으면 기록을 지운다).
 * 로그인은 한 곳(IP)에서 한 계정에 시도하는 횟수를 가장 좁게 잡고, 계정 전체는 다른 곳에서 쌓인 실패로
 * 주인이 막히지 않게 더 넉넉히, 한 시간 안에 풀리는 창으로 둔다. IP 전체도 한 사무실이 함께 쓸 수 있어 넉넉히 둔다.
 * 그 계정으로 로그인한 적 있는 기기는 이 셋 대신 기기별로만 센다 (src/lib/known-device.ts).
 */
export const ATTEMPT_LIMITS = {
  loginIp: [{ ms: 10 * MIN, max: 30 }, { ms: DAY, max: 200 }],
  loginAccountIp: [{ ms: 10 * MIN, max: 10 }, { ms: HOUR, max: 20 }],
  loginAccount: [{ ms: HOUR, max: 50 }],
  /** 새 기기 로그인 인증번호 요청. 계정이 있는지, 메일을 보냈는지와 상관없이 센다 */
  loginCodeIp: [{ ms: 10 * MIN, max: 10 }, { ms: DAY, max: 40 }],
  /** 새 기기 로그인 인증번호 메일을 한 계정(받는 주소)에 보내는 수 */
  loginCodeMail: [{ ms: HOUR, max: 5 }, { ms: DAY, max: 10 }],
  /** 보호 중인 계정 하나에 인증번호를 내는 횟수. 요청별 · IP별 제한에 더한 전체 상한이라, 주인이 막히지 않게 아주 넉넉히 둔다 */
  loginCodeAccount: [{ ms: HOUR, max: 2000 }],
  /** 보호 중인 계정에 맞는 인증번호를 내고 비밀번호를 확인하는 횟수. 맞는 번호를 낸 때만 세므로 번호를 모르는 사람은 채울 수 없다 */
  loginByCode: [{ ms: HOUR, max: 10 }],
  /** 기기 하나에서 한 계정. IP 제한이 함께 걸리지 않으므로 loginAccountIp만큼 좁게 둔다 */
  loginDevice: [{ ms: 10 * MIN, max: 10 }, { ms: HOUR, max: 20 }],
  /** 로그인한 사용자의 현재 비밀번호 확인 (비밀번호 변경 · 탈퇴 등을 합쳐서) */
  currentPassword: [{ ms: 10 * MIN, max: 10 }, { ms: HOUR, max: 20 }],
  /** 가입 화면의 아이디 중복 확인 */
  usernameIp: [{ ms: 10 * MIN, max: 30 }, { ms: DAY, max: 200 }],
} satisfies Record<string, Window[]>;

/** 프로젝트 초대 요청 제한 (보내는 사람 기준, 실패한 요청도 센다). 새 팀을 한꺼번에 초대할 수 있게 넉넉히 둔다 */
export const INVITE_LIMITS: Window[] = [{ ms: 10 * MIN, max: 30 }, { ms: DAY, max: 100 }];

/** 테스트 알림: 사용자 하나. 여러 기기를 바꿔 가며 확인해도 걸리지 않게 둔다 */
export const TEST_PUSH_LIMIT: Window[] = [{ ms: 10 * MIN, max: 10 }, { ms: DAY, max: 50 }];

export const TOTAL_LIMIT_MESSAGE = "요청이 많아 잠시 후 다시 시도해 주세요.";

/** 메일을 보낼 수 없는 동안의 안내: 발송 설정이 없거나, 멈춘 중이거나, 보내는 쪽 실패가 전체 상한만큼 쌓였을 때 */
export const MAIL_DOWN_MESSAGE = "인증 메일을 보낼 수 없습니다. 잠시 후 다시 시도하거나 관리자에게 문의해 주세요.";

export type RateRule = { key: string; windows: Window[]; message: (waitMs: number) => string };

/**
 * 발송 멈춤: 메일 계정 문제(MailAccountError)가 나면 한 줄 남기고, 그 뒤 5분 동안은 보내지 않는다.
 * 로그인 실패나 한도 초과가 되풀이되면 메일 서비스가 계정을 잠가 장애가 길어질 수 있다. 시간이 지나면 저절로 풀린다.
 */
export const MAIL_PAUSE_RULE: RateRule = { key: "mail:pause", windows: [{ ms: 5 * MIN, max: 1 }], message: () => MAIL_DOWN_MESSAGE };

/**
 * 요청자 IP. x-forwarded-for의 첫 값 → x-real-ip → x-vercel-forwarded-for 순으로 처음 나온 올바른 주소를 쓴다.
 * Vercel은 이 헤더들을 직접 덮어쓰므로 요청자가 꾸밀 수 없다. 다른 곳에 배포하면 앞단 프록시가 덮어쓰게 해야 한다.
 */
export function clientIp(headers: { get(name: string): string | null }): string | null {
  for (const name of ["x-forwarded-for", "x-real-ip", "x-vercel-forwarded-for"]) {
    const first = headers.get(name)?.split(",")[0].trim();
    if (!first) continue;
    const ip = first.replace(/^::ffff:(?=\d+\.)/i, ""); // IPv4가 IPv6 표기로 온 경우
    if (isIP(ip)) return ip;
  }
  return null;
}

/** IPv6는 한 사람이 /64 대역을 통째로 받아 주소를 마음대로 바꿀 수 있으므로 앞 64비트로 묶는다 */
export function ipBucket(ip: string) {
  if (isIP(ip) !== 6) return ip;
  const [head, tail] = ip.split("%")[0].split("::");
  const h = head ? head.split(":") : [];
  const t = tail ? tail.split(":") : [];
  const tailSize = t.length + (tail?.includes(".") ? 1 : 0); // 끝에 IPv4 표기가 오면 두 칸을 차지한다
  const groups = tail === undefined ? h : [...h, ...Array<string>(Math.max(0, 8 - h.length - tailSize)).fill("0"), ...t];
  return `${groups.slice(0, 4).map((g) => parseInt(g, 16).toString(16)).join(":")}::/64`;
}

const isLoopback = (ip: string) => ip === "::1" || ip.startsWith("127.");

/** IP와 사용자 id, 이메일 주소를 그대로 남기지 않는다 */
const hashed = (kind: string, value: string) =>
  `${kind}:${createHash("sha256").update(`${kind}:${value}:${hashSecret()}`).digest("hex").slice(0, 32)}`;

type Requester = { ip: string | null; userId?: string; realMail: boolean };

// IP를 알 수 없는 요청은 한 묶음으로 센다: 헤더를 비워 제한을 피하지 못하게
const ipKeyValue = (ip: string | null) => (ip ? ipBucket(ip) : "unknown");
const countsIp = ({ ip, realMail }: Requester) => realMail || !ip || !isLoopback(ip);

/**
 * 인증 메일 요청 하나에 적용할 제한.
 * realMail이 false(개발용 메일함)면 메일이 실제로 나가지 않으므로 전체 상한은 세지 않고,
 * 내 컴퓨터에서 온 요청은 IP 제한도 세지 않는다 (E2E가 localhost에서 가입을 되풀이한다).
 */
export function mailRules(by: Requester): RateRule[] {
  const { ip, userId, realMail } = by;
  const rules: RateRule[] = [];
  if (countsIp(by)) rules.push({ key: hashed("ip", ipKeyValue(ip)), windows: MAIL_LIMITS.ip, message: waitMessage });
  if (userId) rules.push({ key: hashed("user", userId), windows: MAIL_LIMITS.user, message: waitMessage });
  if (realMail) rules.push({ key: "mail:total", windows: MAIL_LIMITS.total, message: () => TOTAL_LIMIT_MESSAGE });
  return rules;
}

/** 제한 없이 꼭 보내는 메일도 전체 발송량에는 센다 */
export async function countTotalMail(client: HitClient) {
  await client.rateLimitHit.createMany({ data: [{ key: "mail:total" }] });
}

const MAIL_FAIL_TOTAL_KEY = "mail:fail-total";

/** 인증 메일 요청 하나에 적용할 발송 실패 제한. IP를 세지 않는 경우는 mailRules와 같다 */
export function mailFailureRules(by: Requester & { email: string }): RateRule[] {
  const { ip, userId, email, realMail } = by;
  const rules: RateRule[] = [];
  if (countsIp(by)) rules.push({ key: hashed("fail-ip", ipKeyValue(ip)), windows: MAIL_FAILURE_LIMITS.ip, message: waitMessage });
  if (userId) rules.push({ key: hashed("fail-user", userId), windows: MAIL_FAILURE_LIMITS.user, message: waitMessage });
  rules.push({ key: hashed("fail-email", email.toLowerCase()), windows: MAIL_FAILURE_LIMITS.email, message: waitMessage });
  if (realMail) rules.push({ key: MAIL_FAIL_TOTAL_KEY, windows: MAIL_FAILURE_LIMITS.total, message: () => MAIL_DOWN_MESSAGE });
  return rules;
}

/** 받는 주소의 문제로 실패했을 때 기록할 제한: 발송 경로는 정상이므로 서비스 전체 상한은 뺀다 */
export const recipientFailureRules = (rules: RateRule[]) => rules.filter((r) => r.key !== MAIL_FAIL_TOTAL_KEY);

/**
 * 로그인 한 번에 적용할 제한. account는 사용자 id, 없는 계정이면 입력한 아이디·이메일.
 * deviceId는 그 계정으로 로그인한 적 있는 기기일 때만 넘긴다: 같은 IP나 다른 곳에서 쌓인 실패와 상관없이 그 기기의 횟수로만 센다.
 */
export function loginRules(by: Requester & { account: string; deviceId?: string }): RateRule[] {
  const message = (ms: number) => waitMessage(ms, "로그인 시도가 너무 많습니다.");
  if (by.deviceId) return [{ key: hashed("login-device", `${by.account}|${by.deviceId}`), windows: ATTEMPT_LIMITS.loginDevice, message }];
  const rules: RateRule[] = [];
  if (countsIp(by)) rules.push({ key: hashed("login-ip", ipKeyValue(by.ip)), windows: ATTEMPT_LIMITS.loginIp, message });
  rules.push({ key: hashed("login-account-ip", `${by.account}|${ipKeyValue(by.ip)}`), windows: ATTEMPT_LIMITS.loginAccountIp, message });
  rules.push(loginAccountRule(by.account));
  return rules;
}

/** 계정 전체 로그인 제한. 이것에 걸린 계정은 이메일 인증번호로 새 기기를 등록하고 로그인할 수 있다 (src/auth.ts) */
export const loginAccountRule = (account: string): RateRule => ({
  key: hashed("login-account", account),
  windows: ATTEMPT_LIMITS.loginAccount,
  message: (ms) => waitMessage(ms, "로그인 시도가 너무 많습니다."),
});

/** 계정 보호 중에 인증번호를 확인하기 전에 계정마다 적용할 제한 */
export const loginCodeAccountRule = (account: string): RateRule => ({
  key: hashed("login-code-account", account),
  windows: ATTEMPT_LIMITS.loginCodeAccount,
  message: (ms) => waitMessage(ms, "로그인 시도가 너무 많습니다."),
});

/** 계정 보호 중에 인증번호를 확인한 뒤 비밀번호를 볼 때 적용할 제한 */
export const loginByCodeRules = (account: string): RateRule[] => [
  { key: hashed("login-by-code", account), windows: ATTEMPT_LIMITS.loginByCode, message: (ms) => waitMessage(ms, "로그인 시도가 너무 많습니다.") },
];

/** 메일 제한 가운데 서비스 전체에 걸리는 것만. 누구에게 보내는지와 상관없으므로 요청한 화면에 바로 알려도 된다 */
export const serviceMailRules = (realMail: boolean): RateRule[] =>
  [MAIL_PAUSE_RULE, ...mailRules({ ip: null, realMail }), ...mailFailureRules({ ip: null, email: "", realMail })].filter((r) => r.key.startsWith("mail:"));

/** 새 기기 로그인 인증번호 요청 한 번에 적용할 제한. 메일을 보냈는지와 상관없이 세므로 인증 메일의 IP 제한(MAIL_LIMITS.ip) 대신 쓴다 */
export function loginCodeRules(by: Requester): RateRule[] {
  return countsIp(by) ? [{ key: hashed("login-code-ip", ipKeyValue(by.ip)), windows: ATTEMPT_LIMITS.loginCodeIp, message: waitMessage }] : [];
}

/** 새 기기 로그인 인증번호를 새로 보낼 때 계정마다 적용할 제한. 걸려도 요청한 화면에는 알리지 않는다 */
export const loginCodeMailRule = (email: string): RateRule => ({
  key: hashed("login-code-mail", email.toLowerCase()),
  windows: ATTEMPT_LIMITS.loginCodeMail,
  message: waitMessage,
});

/** 현재 비밀번호 확인 한 번에 적용할 제한 */
export function currentPasswordRules(userId: string): RateRule[] {
  const message = (ms: number) => waitMessage(ms, "비밀번호를 여러 번 잘못 입력했습니다.");
  return [{ key: hashed("password", userId), windows: ATTEMPT_LIMITS.currentPassword, message }];
}

/** 아이디 중복 확인 한 번에 적용할 제한 */
export function usernameRules(by: Requester): RateRule[] {
  return countsIp(by) ? [{ key: hashed("username-ip", ipKeyValue(by.ip)), windows: ATTEMPT_LIMITS.usernameIp, message: waitMessage }] : [];
}

/** 프로젝트 초대 요청 하나에 적용할 제한 */
export const inviteRules = (userId: string): RateRule[] => [{ key: hashed("invite", userId), windows: INVITE_LIMITS, message: waitMessage }];

/** 테스트 알림 요청 하나에 적용할 제한 */
export const testPushRules = (userId: string): RateRule[] => [
  { key: hashed("test-push", userId), windows: TEST_PUSH_LIMIT, message: waitMessage },
];

export function waitMessage(waitMs: number, reason = "요청이 너무 많습니다.") {
  const min = Math.max(1, Math.ceil(waitMs / MIN));
  return `${reason} ${min < 60 ? `${min}분` : `${Math.ceil(min / 60)}시간`} 후에 다시 시도해 주세요.`;
}

/** 지금 요청하려면 더 기다려야 하는 시간(ms). 0이면 바로 가능. hits는 최근 것부터 */
export function waitFor(hits: Date[], windows: Window[], now: Date) {
  // 창마다 max번째로 최근인 기록이 창 밖으로 나가야 한 자리가 난다
  return Math.max(0, ...windows.map((w) => (hits.length < w.max ? 0 : hits[w.max - 1].getTime() + w.ms - now.getTime())));
}

type HitClient = Pick<Prisma.TransactionClient, "rateLimitHit">;

/** 제한 하나를 확인해, 걸리면 안내 문구를 돌려준다 */
async function limitedBy(client: HitClient, { key, windows, message }: RateRule, now: Date) {
  const hits = await client.rateLimitHit.findMany({
    where: { key, createdAt: { gt: new Date(now.getTime() - Math.max(...windows.map((w) => w.ms))) } },
    orderBy: { createdAt: "desc" },
    take: Math.max(...windows.map((w) => w.max)),
    select: { createdAt: true },
  });
  const wait = waitFor(hits.map((h) => h.createdAt), windows, now);
  return wait > 0 ? message(wait) : null;
}

/**
 * 제한을 모두 확인하고, 통과하면 이번 요청을 기록해 그 기록의 id를 돌려준다 (발송이 실패하면 refundRateLimit으로 지운다).
 * 걸리면 기록하지 않고 안내 문구와 걸린 제한의 key를 돌려준다 (거절된 요청까지 세면 계속 누르는 동안 영영 풀리지 않는다).
 * 확인과 기록을 DB 함수(take_rate_limit) 호출 한 번으로 끝내 DB 왕복이 한 번이고, 트랜잭션 밖에서 불러도 된다.
 * 함수가 key별 잠금을 트랜잭션이 끝날 때까지(밖에서 부르면 호출이 끝날 때까지) 쥐므로 여러 인스턴스의 동시 요청도 정확히 센다.
 * 잠금은 항상 rules 순서(IP → 사용자 → 전체)로 잡아 서로 물리지 않고, IP에서 걸린 요청은 전체 잠금까지 가지 않는다.
 */
export async function takeRateLimit(
  client: Pick<Prisma.TransactionClient, "$queryRaw">,
  rules: RateRule[],
  now?: Date,
): Promise<{ limited: string; ruleKey: string } | { limited: null; hitIds: string[] }> {
  const hits = rules.map(({ key, windows }) => ({ id: randomUUID(), key, windows }));
  // now를 넘기지 않으면 함수가 잠금을 기다린 뒤의 시각을 쓴다
  const [blocked] = await client.$queryRaw<{ rule_index: number; wait_ms: number }[]>`
    SELECT rule_index, wait_ms FROM take_rate_limit(${JSON.stringify(hits)}::text::jsonb, ${now?.toISOString() ?? null}::text::timestamp)`;
  if (blocked) return { limited: rules[blocked.rule_index].message(blocked.wait_ms), ruleKey: rules[blocked.rule_index].key };
  return { limited: null, hitIds: hits.map((h) => h.id) };
}

/**
 * 실패 제한에 걸렸는지 확인만 한다. 실패는 발송이 끝난 뒤에 refundRateLimit이 기록한다.
 * 잠그지 않으므로 아직 보내는 중인 요청만큼은 상한을 조금 넘을 수 있다 (그 수는 takeRateLimit의 요청 제한이 막는다).
 */
export async function checkFailureLimit(client: HitClient, rules: RateRule[], now = new Date()) {
  for (const rule of rules) {
    const limited = await limitedBy(client, rule, now);
    if (limited) return limited;
  }
  return null;
}

/**
 * 발송이 확실히 실패한 요청의 기록(hitIds)을 지우고, 대신 실패로 센다.
 * 한 번에 커밋해야 한쪽만 남지 않으므로 트랜잭션에서 부른다. 자기 기록만 지우고 새로 더하므로 잠금은 필요 없다.
 */
export async function refundRateLimit(tx: HitClient, hitIds: string[], failureRules: RateRule[], createdAt = new Date()) {
  await tx.rateLimitHit.deleteMany({ where: { id: { in: hitIds } } });
  await tx.rateLimitHit.createMany({ data: failureRules.map(({ key }) => ({ key, createdAt })) });
}

/** 어느 창에도 들어가지 않는 하루 지난 기록을 지운다 */
export async function pruneRateLimit(client: Pick<Prisma.TransactionClient, "rateLimitHit">, now = new Date()) {
  await client.rateLimitHit.deleteMany({ where: { createdAt: { lt: new Date(now.getTime() - DAY) } } });
}
