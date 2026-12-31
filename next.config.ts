import type { NextConfig } from "next";
import path from "node:path";

/**
 * 스크립트까지 다루는 CSP. 아직 막지 않고 브라우저 콘솔에 위반만 남긴다(Report-Only).
 * - 인라인 스크립트: Next가 화면 데이터를 인라인 스크립트로 넣는다. 막으려면 요청마다 nonce를 붙여야 한다
 * - eval: zod가 쓸 수 있는지 한 번 시험해 보고, 막히면 쓰지 않는다(가입 화면). 위반이 남아도 동작에는 영향이 없다
 * - 인라인 스타일: FullCalendar가 <style>을 넣고, 화면 곳곳에서 style 속성을 쓴다
 * - data: 글꼴은 FullCalendar 아이콘, data: 이미지는 입력칸 화살표
 */
const contentSecurityPolicy = [
  "default-src 'self'",
  // 개발 서버의 새로고침 기능은 eval을 쓴다
  `script-src 'self' 'unsafe-inline'${process.env.NODE_ENV === "development" ? " 'unsafe-eval'" : ""}`,
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data:",
  "font-src 'self' data:",
  "connect-src 'self'",
  "worker-src 'self'",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
].join("; ");

const securityHeaders = [
  { key: "Content-Security-Policy", value: "frame-ancestors 'none'" },
  { key: "Content-Security-Policy-Report-Only", value: contentSecurityPolicy },
  { key: "X-Frame-Options", value: "DENY" },
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
];

const nextConfig: NextConfig = {
  poweredByHeader: false,
  headers: async () => [{ source: "/:path*", headers: securityHeaders }],
  outputFileTracingRoot: path.join(__dirname),
  serverExternalPackages: ["web-push", "bcryptjs"],
};

export default nextConfig;
