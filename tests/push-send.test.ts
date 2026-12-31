import { createECDH, randomBytes } from "node:crypto";
import { createServer, type Server } from "node:https";
import type { ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/** 실제 web-push를 이 컴퓨터의 가짜 HTTPS 푸시 서버에 붙인다 (진짜 푸시 서비스에는 연결하지 않는다). */
type Sub = { id: string; userId: string; endpoint: string; p256dh: string; auth: string; stalledAt: Date | null };
const mem = vi.hoisted(() => ({ subs: [] as Sub[] }));
vi.mock("@/lib/db", () => ({
  db: {
    pushSubscription: {
      findMany: async () => mem.subs.map((s) => ({ ...s })),
      updateMany: async ({ where, data }: { where: { id: { in: string[] } }; data: Partial<Sub> }) => {
        for (const s of mem.subs) if (where.id.in.includes(s.id)) Object.assign(s, data);
      },
    },
  },
}));
// 가짜 서버(localhost)로도 보낼 수 있게 한다. 주소 확인은 reminders.test.ts와 push-delivery.db.test.ts가 본다
vi.mock("@/lib/push-endpoint", () => ({ isPushEndpoint: () => true }));

import { PUSH_CONCURRENCY, sendPush } from "@/lib/push";
import { generateVAPIDKeys } from "web-push";

// localhost만 가리키는 테스트 전용 자체 서명 인증서. 다른 곳에는 쓰지 않는다
const TEST_KEY = `-----BEGIN PRIVATE KEY-----
MIGHAgEAMBMGByqGSM49AgEGCCqGSM49AwEHBG0wawIBAQQg0lVlCONWXxV5EzxA
PFpzgv8GxUu5D/GQadYaAtZSp2ShRANCAATyiV2H8xI2mxcXoIR99ZurmEKnET3S
GwiEvR5kgDzzZYXAmW4MVaPsqzb6+/qROtB7dyyKfGxQXzBG70ko1GQM
-----END PRIVATE KEY-----`;
const TEST_CERT = `-----BEGIN CERTIFICATE-----
MIIBlTCCATugAwIBAgIUX7FzDFuNeVZNx+WEvCfIYiDeVpwwCgYIKoZIzj0EAwIw
FDESMBAGA1UEAwwJbG9jYWxob3N0MCAXDTI2MTIzMDEwMDgxM1oYDzIxMjYxMjA2
MTAwODEzWjAUMRIwEAYDVQQDDAlsb2NhbGhvc3QwWTATBgcqhkjOPQIBBggqhkjO
PQMBBwNCAATyiV2H8xI2mxcXoIR99ZurmEKnET3SGwiEvR5kgDzzZYXAmW4MVaPs
qzb6+/qROtB7dyyKfGxQXzBG70ko1GQMo2kwZzAdBgNVHQ4EFgQUIZ7Slxq6hsoD
5Q18hCxY5k3JXzIwHwYDVR0jBBgwFoAUIZ7Slxq6hsoD5Q18hCxY5k3JXzIwDwYD
VR0TAQH/BAUwAwEB/zAUBgNVHREEDTALgglsb2NhbGhvc3QwCgYIKoZIzj0EAwID
SAAwRQIgY/tZzGYmLQUqZC80VsJ/RtAngh2sLHpNrNek+vC6HLcCIQCvmKSkc/CJ
joHZa/BqH1B7e+HnIdXOU2e/RFva5jUx+Q==
-----END CERTIFICATE-----`;

const newSub = (id: string, port: number): Sub => {
  const ecdh = createECDH("prime256v1");
  ecdh.generateKeys();
  return {
    id,
    userId: "u",
    endpoint: `https://localhost:${port}/${id}`,
    p256dh: ecdh.getPublicKey("base64url"),
    auth: randomBytes(16).toString("base64url"),
    stalledAt: null,
  };
};

describe("멈춘 구독과 정상 구독이 같은 푸시 서버에 있음", () => {
  const NORMAL = PUSH_CONCURRENCY * 2;
  let server: Server;
  let received: string[];
  let stall: (res: ServerResponse) => void;
  let timers: ReturnType<typeof setInterval>[];

  beforeEach(async () => {
    received = [];
    timers = [];
    server = createServer({ key: TEST_KEY, cert: TEST_CERT }, (req, res) => {
      req.resume();
      if (req.url!.startsWith("/stalled")) return stall(res);
      received.push(req.url!.slice(1));
      res.writeHead(201).end();
    });
    await new Promise<void>((r) => server.listen(0, r));
    const { port } = server.address() as AddressInfo;
    mem.subs = [
      ...Array.from({ length: PUSH_CONCURRENCY }, (_, i) => newSub(`stalled${i}`, port)),
      ...Array.from({ length: NORMAL }, (_, i) => newSub(`ok${i}`, port)),
    ];
    const vapid = generateVAPIDKeys();
    vi.stubEnv("NEXT_PUBLIC_VAPID_PUBLIC_KEY", vapid.publicKey);
    vi.stubEnv("VAPID_PRIVATE_KEY", vapid.privateKey);
    vi.stubEnv("VAPID_SUBJECT", "mailto:test@example.test");
    vi.stubEnv("NODE_TLS_REJECT_UNAUTHORIZED", "0"); // 위의 자체 서명 인증서를 받아들인다
    vi.spyOn(console, "error").mockImplementation(() => {});
  });
  afterEach(async () => {
    timers.forEach(clearInterval);
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
    server.closeAllConnections();
    await new Promise((r) => server.close(r));
  });

  it.each([
    ["아무 응답도 하지 않아도", () => {}],
    [
      "응답을 1초마다 조금씩 끝없이 보내도",
      (res: ServerResponse) => {
        res.writeHead(200);
        res.write(".");
        timers.push(setInterval(() => res.write("."), 1_000));
      },
    ],
  ])("%s 정상 구독에는 모두 보낸다", async (_, act) => {
    stall = act;
    expect(await sendPush("u", { title: "t", body: "b", link: "/today" })).toBe(true);
    expect(received).toHaveLength(NORMAL);
    expect(new Set(received).size).toBe(NORMAL);
    const stalled = mem.subs.filter((s) => s.stalledAt).map((s) => s.id);
    expect(stalled).toHaveLength(PUSH_CONCURRENCY);
    expect(stalled.every((id) => id.startsWith("stalled"))).toBe(true);
  }, 40_000);
});
