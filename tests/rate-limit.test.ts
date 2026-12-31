import type { Prisma } from "@prisma/client";
import { describe, expect, it } from "vitest";
import {
  checkFailureLimit,
  clientIp,
  currentPasswordRules,
  ipBucket,
  loginRules,
  MAIL_DOWN_MESSAGE,
  MAIL_FAILURE_LIMITS,
  MAIL_LIMITS,
  MAIL_PAUSE_RULE,
  mailFailureRules,
  mailRules,
  pruneRateLimit,
  type RateRule,
  usernameRules,
  refundRateLimit,
  takeRateLimit as takeHits,
  TOTAL_LIMIT_MESSAGE,
  waitFor,
  waitMessage,
} from "@/lib/rate-limit";

const MIN = 60_000;
const HOUR = 60 * MIN;
const T0 = new Date("2026-12-29T00:00:00Z").getTime();
const at = (ms: number) => new Date(T0 + ms);

type Tx = Pick<Prisma.TransactionClient, "$queryRaw" | "rateLimitHit">;
type Hit = { id?: string; key: string; createdAt: Date };

/** 걸렸을 때의 안내 문구만 (통과하면 null) */
const takeRateLimit = async (tx: Tx, rules: RateRule[], now: Date) => (await takeHits(tx, rules, now)).limited;

/** 기록을 메모리에 두는 가짜 트랜잭션. $queryRaw는 DB 함수 take_rate_limit을 흉내 낸다 (진짜 함수는 rate-limit.db.test.ts에서 확인) */
function fakeTx() {
  const rows: Hit[] = [];
  const tx = {
    $queryRaw: async (_sql: TemplateStringsArray, rulesJson: string, now: string) => {
      const t = new Date(now);
      const rules: (Pick<RateRule, "key" | "windows"> & { id: string })[] = JSON.parse(rulesJson);
      for (const [rule_index, { key, windows }] of rules.entries()) {
        const hits = rows.filter((r) => r.key === key).map((r) => r.createdAt);
        const wait_ms = waitFor(hits.sort((a, b) => b.getTime() - a.getTime()), windows, t);
        if (wait_ms > 0) return [{ rule_index, wait_ms }];
      }
      rows.push(...rules.map(({ id, key }) => ({ id, key, createdAt: t })));
      return [];
    },
    rateLimitHit: {
      findMany: async ({ where, take }: { where: { key: string; createdAt: { gt: Date } }; take: number }) =>
        rows
          .filter((r) => r.key === where.key && r.createdAt > where.createdAt.gt)
          .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())
          .slice(0, take),
      createMany: async ({ data }: { data: Hit[] }) => void rows.push(...data),
      deleteMany: async ({ where }: { where: { createdAt?: { lt: Date }; id?: { in: string[] } } }) => {
        const keep = rows.filter((r) => (where.id ? !where.id.in.includes(r.id!) : r.createdAt >= where.createdAt!.lt));
        rows.splice(0, rows.length, ...keep);
      },
    },
  };
  return { rows, tx: tx as unknown as Tx };
}

const ipOf = (n: number) => `203.0.${Math.floor(n / 250)}.${(n % 250) + 1}`;

describe("IP별 제한", () => {
  const rules = mailRules({ ip: "203.0.113.7", realMail: true });

  it("10분에 10번까지 받고, 11번째는 남은 시간을 알린다", async () => {
    const { tx, rows } = fakeTx();
    for (let i = 0; i < 10; i++) expect(await takeRateLimit(tx, rules, at(i * 30_000))).toBeNull();
    const saved = rows.length;
    expect(await takeRateLimit(tx, rules, at(5 * MIN))).toBe("요청이 너무 많습니다. 5분 후에 다시 시도해 주세요.");
    expect(rows.length).toBe(saved); // 거절된 요청은 세지 않는다
    // 다른 IP는 영향이 없다
    expect(await takeRateLimit(tx, mailRules({ ip: "203.0.113.8", realMail: true }), at(5 * MIN))).toBeNull();
  });

  it("가장 오래된 기록이 창 밖으로 나가면 한 번씩 풀린다", async () => {
    const { tx } = fakeTx();
    for (let i = 0; i < 10; i++) await takeRateLimit(tx, rules, at(i * MIN));
    expect(await takeRateLimit(tx, rules, at(10 * MIN - 1))).toMatch(/1분 후/);
    expect(await takeRateLimit(tx, rules, at(10 * MIN))).toBeNull();
    expect(await takeRateLimit(tx, rules, at(10 * MIN))).toMatch(/1분 후/);
  });

  it("천천히 보내도 하루 40번에서 막히고, 하루가 지나면 풀린다", async () => {
    const { tx } = fakeTx();
    for (let i = 0; i < 40; i++) expect(await takeRateLimit(tx, rules, at(i * 15 * MIN))).toBeNull();
    expect(await takeRateLimit(tx, rules, at(10 * HOUR))).toBe("요청이 너무 많습니다. 14시간 후에 다시 시도해 주세요.");
    expect(await takeRateLimit(tx, rules, at(24 * HOUR))).toBeNull();
  });
});

describe("사용자별 제한", () => {
  it("IP를 바꿔도 같은 사용자는 막고, 다른 사용자는 받는다", async () => {
    const { tx } = fakeTx();
    for (let i = 0; i < 5; i++) expect(await takeRateLimit(tx, mailRules({ ip: ipOf(i), userId: "u1", realMail: true }), at(0))).toBeNull();
    expect(await takeRateLimit(tx, mailRules({ ip: ipOf(9), userId: "u1", realMail: true }), at(0))).toMatch(/10분 후/);
    expect(await takeRateLimit(tx, mailRules({ ip: ipOf(9), userId: "u2", realMail: true }), at(0))).toBeNull();
  });
});

describe("로그인 · 현재 비밀번호 제한", () => {
  const login = (ip: string, account: string, realMail = true) => loginRules({ ip, account, realMail });

  it("한 IP에서 한 계정에 10분에 10번까지, 다른 계정과 다른 IP는 영향이 없다", async () => {
    const { tx } = fakeTx();
    for (let i = 0; i < 10; i++) expect(await takeRateLimit(tx, login(ipOf(1), "u1"), at(0))).toBeNull();
    expect(await takeRateLimit(tx, login(ipOf(1), "u1"), at(MIN))).toBe("로그인 시도가 너무 많습니다. 9분 후에 다시 시도해 주세요.");
    expect(await takeRateLimit(tx, login(ipOf(1), "u2"), at(MIN))).toBeNull();
    expect(await takeRateLimit(tx, login(ipOf(2), "u1"), at(MIN))).toBeNull();
    expect(await takeRateLimit(tx, login(ipOf(1), "u1"), at(10 * MIN))).toBeNull();
  });

  it("계정 전체로는 IP가 달라도 한 시간에 50번까지 받는다", async () => {
    const { tx } = fakeTx();
    for (let i = 0; i < 50; i++) expect(await takeRateLimit(tx, login(ipOf(i), "u1"), at(0))).toBeNull();
    expect(await takeRateLimit(tx, login(ipOf(60), "u1"), at(0))).toMatch(/^로그인 시도가 너무 많습니다/);
    expect(await takeRateLimit(tx, login(ipOf(60), "u1"), at(HOUR))).toBeNull();
  });

  describe("로그인한 적 있는 기기", () => {
    const known = (ip: string, account: string, deviceId = "d1") => loginRules({ ip, account, realMail: true, deviceId });

    it("계정 전체 제한이 차도 받고, 계정 전체 횟수에도 더하지 않는다", async () => {
      const { tx } = fakeTx();
      for (let i = 0; i < 49; i++) await takeRateLimit(tx, login(ipOf(i), "u1"), at(0));
      for (let i = 0; i < 5; i++) expect(await takeRateLimit(tx, known(ipOf(100), "u1"), at(0))).toBeNull();
      expect(await takeRateLimit(tx, login(ipOf(60), "u1"), at(0))).toBeNull(); // 50번째
      expect(await takeRateLimit(tx, login(ipOf(61), "u1"), at(0))).toMatch(/^로그인 시도가 너무 많습니다/);
      expect(await takeRateLimit(tx, known(ipOf(100), "u1"), at(0))).toBeNull();
    });

    it("같은 IP에서 IP 제한이나 IP와 계정 조합 제한이 차도 받고, 처음 보는 기기는 막는다", async () => {
      const ip = fakeTx().tx;
      for (let i = 0; i < 30; i++) await takeRateLimit(ip, login(ipOf(1), `u${i}`), at(0));
      expect(await takeRateLimit(ip, login(ipOf(1), "u99"), at(0))).toMatch(/10분 후/);
      expect(await takeRateLimit(ip, known(ipOf(1), "u99"), at(0))).toBeNull();

      const pair = fakeTx().tx;
      for (let i = 0; i < 10; i++) await takeRateLimit(pair, login(ipOf(1), "u1"), at(0));
      expect(await takeRateLimit(pair, login(ipOf(1), "u1"), at(0))).toMatch(/10분 후/);
      expect(await takeRateLimit(pair, known(ipOf(1), "u1"), at(0))).toBeNull();
    });

    it("IP를 바꿔도 기기 하나에서 10분에 10번 · 한 시간에 20번까지만 받는다", async () => {
      const { tx } = fakeTx();
      for (let i = 0; i < 10; i++) expect(await takeRateLimit(tx, known(ipOf(i), "u1"), at(0))).toBeNull();
      expect(await takeRateLimit(tx, known(ipOf(60), "u1"), at(0))).toBe("로그인 시도가 너무 많습니다. 10분 후에 다시 시도해 주세요.");
      expect(await takeRateLimit(tx, known(ipOf(60), "u1", "d2"), at(0))).toBeNull();
      for (let i = 0; i < 10; i++) expect(await takeRateLimit(tx, known(ipOf(i), "u1"), at(10 * MIN))).toBeNull();
      expect(await takeRateLimit(tx, known(ipOf(60), "u1"), at(20 * MIN))).toMatch(/40분 후/);
    });
  });

  it("IP는 계정이 달라도 10분에 30번까지 받는다", async () => {
    const { tx } = fakeTx();
    for (let i = 0; i < 30; i++) expect(await takeRateLimit(tx, login("203.0.113.7", `u${i}`), at(0))).toBeNull();
    expect(await takeRateLimit(tx, login("203.0.113.7", "u99"), at(0))).toMatch(/^로그인 시도가 너무 많습니다\. 10분 후/);
  });

  it("개발용 메일함의 localhost 요청은 IP로 세지 않고 계정으로만 센다", () => {
    expect(login("127.0.0.1", "u1", false).map((r) => r.key.split(":")[0])).toEqual(["login-account-ip", "login-account"]);
    expect(login("127.0.0.1", "u1").map((r) => r.key.split(":")[0])).toEqual(["login-ip", "login-account-ip", "login-account"]);
  });

  it("아이디 중복 확인은 IP별로 10분에 30번까지 받고, 개발용 메일함의 localhost는 세지 않는다", async () => {
    const { tx } = fakeTx();
    const rules = usernameRules({ ip: "203.0.113.7", realMail: true });
    for (let i = 0; i < 30; i++) expect(await takeRateLimit(tx, rules, at(0))).toBeNull();
    expect(await takeRateLimit(tx, rules, at(0))).toBe("요청이 너무 많습니다. 10분 후에 다시 시도해 주세요.");
    expect(usernameRules({ ip: "::1", realMail: false })).toEqual([]);
  });

  it("현재 비밀번호는 사용자별로 10분에 10번까지, 로그인과 따로 센다", async () => {
    const { tx } = fakeTx();
    for (let i = 0; i < 10; i++) expect(await takeRateLimit(tx, currentPasswordRules("u1"), at(0))).toBeNull();
    expect(await takeRateLimit(tx, currentPasswordRules("u1"), at(0))).toBe("비밀번호를 여러 번 잘못 입력했습니다. 10분 후에 다시 시도해 주세요.");
    expect(await takeRateLimit(tx, currentPasswordRules("u2"), at(0))).toBeNull();
    expect(await takeRateLimit(tx, login("203.0.113.7", "u1"), at(0))).toBeNull();
  });
});

describe("전체 발송량 상한", () => {
  const send = (tx: Tx, n: number, ms: number) => takeRateLimit(tx, mailRules({ ip: ipOf(n), realMail: true }), at(ms));

  it("IP가 모두 달라도 한 시간 60통에서 막고, 시간이 지나면 풀린다", async () => {
    const { tx } = fakeTx();
    for (let i = 0; i < 60; i++) expect(await send(tx, i, 0)).toBeNull();
    expect(await send(tx, 60, HOUR - 1)).toBe(TOTAL_LIMIT_MESSAGE);
    expect(await send(tx, 60, HOUR)).toBeNull();
  });

  it("하루 400통에서 막는다", async () => {
    const { tx } = fakeTx();
    for (let i = 0; i < 400; i++) expect(await send(tx, i, i * 2 * MIN)).toBeNull();
    expect(await send(tx, 400, 800 * MIN)).toBe(TOTAL_LIMIT_MESSAGE);
    expect(await send(tx, 400, 24 * HOUR)).toBeNull();
  });
});

describe("발송 실패 되돌리기", () => {
  const by = { ip: "203.0.113.7", userId: "u1", realMail: true };
  const fails = mailFailureRules({ ...by, email: "a@example.test" });
  const failOnce = async (tx: Tx, ms: number, failureRules = fails) => {
    const taken = await takeHits(tx, mailRules(by), at(ms));
    if (taken.limited === null) await refundRateLimit(tx, taken.hitIds, failureRules, at(ms));
    return taken.limited;
  };

  it("그 요청의 기록만 지우고 실패로 센다", async () => {
    const { tx, rows } = fakeTx();
    await takeRateLimit(tx, mailRules(by), at(0));
    const before = rows.map((r) => r.id);
    await failOnce(tx, 0);
    expect(rows.slice(0, 3).map((r) => r.id)).toEqual(before);
    expect(rows.slice(3).map((r) => r.key.split(":")[0])).toEqual(["fail-ip", "fail-user", "fail-email", "mail"]);
  });

  it("IP와 주소가 모두 달라도 서비스 전체 실패 상한에서 막고, 10분이 지나면 풀린다", async () => {
    const { tx } = fakeTx();
    const rules = (n: number) => mailFailureRules({ ip: ipOf(n), realMail: true, email: `t${n}@example.test` });
    const { max } = MAIL_FAILURE_LIMITS.total[0];
    for (let i = 0; i < max; i++) {
      expect(await checkFailureLimit(tx, rules(i), at(0))).toBeNull();
      await refundRateLimit(tx, [], rules(i), at(0));
    }
    expect(await checkFailureLimit(tx, rules(max), at(10 * MIN - 1))).toBe(MAIL_DOWN_MESSAGE);
    expect(await checkFailureLimit(tx, rules(max), at(10 * MIN))).toBeNull();
  });

  it("발송을 멈추면 5분 동안 막고 저절로 풀린다", async () => {
    const { tx } = fakeTx();
    expect(await checkFailureLimit(tx, [MAIL_PAUSE_RULE], at(0))).toBeNull();
    await refundRateLimit(tx, [], [MAIL_PAUSE_RULE], at(0));
    expect(await checkFailureLimit(tx, [MAIL_PAUSE_RULE], at(5 * MIN - 1))).toBe(MAIL_DOWN_MESSAGE);
    expect(await checkFailureLimit(tx, [MAIL_PAUSE_RULE], at(5 * MIN))).toBeNull();
  });

  it("실패가 상한만큼 쌓이면 막고, 창이 지나면 풀린다", async () => {
    const { tx } = fakeTx();
    for (let i = 0; i < 10; i++) {
      expect(await checkFailureLimit(tx, fails, at(0))).toBeNull();
      await failOnce(tx, 0);
    }
    const rules = (o: object) => mailFailureRules({ ip: "203.0.113.8", realMail: true, email: "b@example.test", ...o });
    const limited = /9분 후/;
    expect(await checkFailureLimit(tx, rules({ email: "a@example.test" }), at(MIN))).toMatch(limited); // 주소 10번
    expect(await checkFailureLimit(tx, rules({ userId: "u1" }), at(MIN))).toMatch(limited); // 사용자 10번
    expect(await checkFailureLimit(tx, rules({ ip: by.ip }), at(MIN))).toBeNull(); // IP는 20번까지
    for (let i = 0; i < 10; i++) await failOnce(tx, 0, rules({ ip: by.ip, email: `c${i}@example.test` }));
    expect(await checkFailureLimit(tx, rules({ ip: by.ip }), at(MIN))).toMatch(limited);
    expect(await checkFailureLimit(tx, fails, at(10 * MIN))).toBeNull();
  });

  it("장애 내내 다시 눌러도 마지막 실패에서 한 시간(주소는 10분)이 지나면 풀린다", () => {
    const longest = (w: { ms: number }[]) => Math.max(...w.map((x) => x.ms));
    expect(longest(MAIL_FAILURE_LIMITS.ip)).toBe(HOUR);
    expect(longest(MAIL_FAILURE_LIMITS.user)).toBe(HOUR);
    expect(longest(MAIL_FAILURE_LIMITS.email)).toBe(10 * MIN);
    // 10분 상한은 같은 요청자의 요청 제한보다 먼저 걸리지 않는다
    for (const [fail, take] of [[MAIL_FAILURE_LIMITS.ip, MAIL_LIMITS.ip], [MAIL_FAILURE_LIMITS.user, MAIL_LIMITS.user], [MAIL_FAILURE_LIMITS.email, MAIL_LIMITS.ip]])
      expect(fail[0].max).toBeGreaterThanOrEqual(take[0].max);
  });

  it("개발용 메일함의 localhost 요청은 IP로 세지 않고, 주소는 대소문자를 가리지 않으며 그대로 남기지 않는다", () => {
    const keys = (email: string) => mailFailureRules({ ip: "127.0.0.1", realMail: false, email }).map((r) => r.key);
    expect(keys("A@example.test")).toEqual(keys("a@example.test"));
    expect(keys("a@example.test")).toHaveLength(1);
    expect(keys("a@example.test")[0]).not.toContain("example");
  });
});

describe("mailRules", () => {
  const kinds = (o: Parameters<typeof mailRules>[0]) => mailRules(o).map((r) => r.key.split(":")[0]);

  it("실제 메일이면 localhost라도 모두 센다", () => {
    expect(kinds({ ip: "127.0.0.1", userId: "u", realMail: true })).toEqual(["ip", "user", "mail"]);
    expect(kinds({ ip: null, realMail: true })).toEqual(["ip", "mail"]);
  });

  it("개발용 메일함이면 전체 상한과 localhost의 IP 제한만 뺀다", () => {
    expect(kinds({ ip: "::1", realMail: false })).toEqual([]);
    expect(kinds({ ip: "127.0.0.1", userId: "u", realMail: false })).toEqual(["user"]);
    expect(kinds({ ip: "203.0.113.7", realMail: false })).toEqual(["ip"]);
    expect(kinds({ ip: null, realMail: false })).toEqual(["ip"]);
  });

  it("IP와 사용자 id를 그대로 남기지 않는다", () => {
    const keys = mailRules({ ip: "203.0.113.7", userId: "user-1", realMail: true }).map((r) => r.key).join();
    expect(keys).not.toContain("203.0.113.7");
    expect(keys).not.toContain("user-1");
  });
});

describe("clientIp", () => {
  const ip = (h: Record<string, string>) => clientIp(new Headers(h));

  it("x-forwarded-for의 첫 값 → x-real-ip → x-vercel-forwarded-for 순으로 고른다", () => {
    const all = { "x-forwarded-for": "203.0.113.1, 10.0.0.1, 10.0.0.2", "x-real-ip": "203.0.113.2", "x-vercel-forwarded-for": "203.0.113.3" };
    expect(ip(all)).toBe("203.0.113.1");
    expect(ip({ "x-real-ip": "203.0.113.2", "x-vercel-forwarded-for": "203.0.113.3" })).toBe("203.0.113.2");
    expect(ip({ "x-vercel-forwarded-for": "203.0.113.3, 10.0.0.1" })).toBe("203.0.113.3");
  });

  it("비었거나 주소가 아닌 값은 건너뛰고, 없으면 null", () => {
    expect(ip({ "x-forwarded-for": "unknown", "x-real-ip": " 203.0.113.2 " })).toBe("203.0.113.2");
    expect(ip({ "x-forwarded-for": "" })).toBeNull();
    expect(ip({})).toBeNull();
  });

  it("IPv6로 표기된 IPv4는 IPv4로 본다", () => {
    expect(ip({ "x-forwarded-for": "::ffff:127.0.0.1" })).toBe("127.0.0.1");
    expect(ip({ "x-forwarded-for": "2001:db8::1" })).toBe("2001:db8::1");
  });
});

describe("ipBucket", () => {
  it("IPv4는 그대로, IPv6는 /64로 묶는다", () => {
    expect(ipBucket("203.0.113.7")).toBe("203.0.113.7");
    expect(ipBucket("2001:db8:1:2:3:4:5:6")).toBe("2001:db8:1:2::/64");
    expect(ipBucket("2001:0DB8:0001:0002::9")).toBe("2001:db8:1:2::/64");
    expect(ipBucket("2001:db8::1")).toBe("2001:db8:0:0::/64");
    expect(ipBucket("2001:db8:1:3::9")).not.toBe(ipBucket("2001:db8:1:2::9"));
  });
});

describe("기다릴 시간과 정리", () => {
  it("여러 창에 걸리면 더 오래 기다리는 쪽을 따른다", () => {
    const hits = Array.from({ length: 40 }, () => at(0));
    expect(waitFor(hits, MAIL_LIMITS.ip, at(0))).toBe(24 * HOUR);
    expect(waitFor(hits.slice(0, 10), MAIL_LIMITS.ip, at(0))).toBe(10 * MIN);
    expect(waitFor(hits.slice(0, 9), MAIL_LIMITS.ip, at(0))).toBe(0);
  });

  it("문구는 올림해서 분·시간으로 보여 준다", () => {
    expect(waitMessage(1)).toContain("1분 후");
    expect(waitMessage(59 * MIN + 1)).toContain("1시간 후");
    expect(waitMessage(61 * MIN)).toContain("2시간 후");
  });

  it("하루 지난 기록만 지운다", async () => {
    const { tx, rows } = fakeTx();
    const rules = mailRules({ ip: "203.0.113.7", realMail: false });
    await takeRateLimit(tx, rules, at(0));
    await takeRateLimit(tx, rules, at(HOUR));
    await pruneRateLimit(tx, at(24 * HOUR + 1));
    expect(rows.map((r) => r.createdAt)).toEqual([at(HOUR)]);
  });
});
