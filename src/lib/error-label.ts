/** 코드로 볼 수 있는 값만 남긴다: 숫자이거나, 공백·@ 없이 짧은 이름 */
const codeOf = (v: unknown) => (typeof v === "number" || (typeof v === "string" && /^[\w.-]{1,64}$/.test(v)) ? String(v) : null);

/**
 * 서버 로그에 남길 오류 표시: 이름과 코드만. 메시지에는 쿼리 값이나 메일 주소가 들어갈 수 있어 남기지 않는다.
 * 코드는 code(Prisma·Node·nodemailer), meta.code(PostgreSQL), responseCode(SMTP), statusCode(HTTP) 순서로 붙인다.
 */
export function errorLabel(e: unknown) {
  if (!e || typeof e !== "object") return "알 수 없는 오류";
  const { name, code, meta, responseCode, statusCode } = e as Record<string, unknown>;
  const codes = [code, (meta as { code?: unknown } | null | undefined)?.code, responseCode, statusCode].flatMap((v) => codeOf(v) ?? []);
  return [codeOf(name) ?? "Error", ...codes].join(" ");
}
