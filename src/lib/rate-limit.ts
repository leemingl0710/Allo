import { createHash } from "node:crypto";
import { isIP } from "node:net";
import type { Prisma } from "@prisma/client";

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

export const TOTAL_LIMIT_MESSAGE = "요청이 많아 잠시 후 다시 시도해 주세요.";

export type RateRule = { key: string; windows: Window[]; message: (waitMs: number) => string };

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

/** IP와 사용자 id를 그대로 남기지 않는다 */
const hashed = (kind: string, value: string) =>
  `${kind}:${createHash("sha256").update(`${kind}:${value}:${process.env.AUTH_SECRET ?? ""}`).digest("hex").slice(0, 32)}`;

/**
 * 인증 메일 요청 하나에 적용할 제한.
 * realMail이 false(개발용 메일함)면 메일이 실제로 나가지 않으므로 전체 상한은 세지 않고,
 * 내 컴퓨터에서 온 요청은 IP 제한도 세지 않는다 (E2E가 localhost에서 가입을 되풀이한다).
 */
export function mailRules({ ip, userId, realMail }: { ip: string | null; userId?: string; realMail: boolean }): RateRule[] {
  const rules: RateRule[] = [];
  // IP를 알 수 없는 요청은 한 묶음으로 센다: 헤더를 비워 제한을 피하지 못하게
  if (realMail || !ip || !isLoopback(ip))
    rules.push({ key: hashed("ip", ip ? ipBucket(ip) : "unknown"), windows: MAIL_LIMITS.ip, message: waitMessage });
  if (userId) rules.push({ key: hashed("user", userId), windows: MAIL_LIMITS.user, message: waitMessage });
  if (realMail) rules.push({ key: "mail:total", windows: MAIL_LIMITS.total, message: () => TOTAL_LIMIT_MESSAGE });
  return rules;
}

export function waitMessage(waitMs: number) {
  const min = Math.max(1, Math.ceil(waitMs / MIN));
  return `요청이 너무 많습니다. ${min < 60 ? `${min}분` : `${Math.ceil(min / 60)}시간`} 후에 다시 시도해 주세요.`;
}

/** 지금 요청하려면 더 기다려야 하는 시간(ms). 0이면 바로 가능. hits는 최근 것부터 */
export function waitFor(hits: Date[], windows: Window[], now: Date) {
  // 창마다 max번째로 최근인 기록이 창 밖으로 나가야 한 자리가 난다
  return Math.max(0, ...windows.map((w) => (hits.length < w.max ? 0 : hits[w.max - 1].getTime() + w.ms - now.getTime())));
}

/**
 * 제한을 모두 확인하고, 통과하면 이번 요청을 기록한다. 걸리면 기록하지 않고 안내 문구를 돌려준다
 * (거절된 요청까지 세면 계속 누르는 동안 영영 풀리지 않는다).
 * key별 잠금을 트랜잭션이 끝날 때까지 쥐므로 여러 인스턴스의 동시 요청도 정확히 센다.
 * 잠금은 항상 rules 순서(IP → 사용자 → 전체)로 잡아 서로 물리지 않고, IP에서 걸린 요청은 전체 잠금까지 가지 않는다.
 */
export async function takeRateLimit(
  tx: Pick<Prisma.TransactionClient, "$executeRaw" | "rateLimitHit">,
  rules: RateRule[],
  now?: Date,
): Promise<string | null> {
  for (const { key, windows, message } of rules) {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`rate:${key}`}))`;
    const at = now ?? new Date(); // 잠금을 기다린 뒤의 시각
    const hits = await tx.rateLimitHit.findMany({
      where: { key, createdAt: { gt: new Date(at.getTime() - Math.max(...windows.map((w) => w.ms))) } },
      orderBy: { createdAt: "desc" },
      take: Math.max(...windows.map((w) => w.max)),
      select: { createdAt: true },
    });
    const wait = waitFor(hits.map((h) => h.createdAt), windows, at);
    if (wait > 0) return message(wait);
  }
  const createdAt = now ?? new Date();
  await tx.rateLimitHit.createMany({ data: rules.map(({ key }) => ({ key, createdAt })) });
  return null;
}

/** 어느 창에도 들어가지 않는 하루 지난 기록을 지운다 */
export async function pruneRateLimit(client: Pick<Prisma.TransactionClient, "rateLimitHit">, now = new Date()) {
  await client.rateLimitHit.deleteMany({ where: { createdAt: { lt: new Date(now.getTime() - DAY) } } });
}
