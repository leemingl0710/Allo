import "server-only";
import { appendFile, mkdir } from "node:fs/promises";
import { join } from "node:path";
import { Resend } from "resend";

export type Mail = { to: string; subject: string; html: string; text: string };

const OUTBOX_DIR = join(process.cwd(), ".mail-outbox");

/**
 * 메일 발송. RESEND_API_KEY가 없으면 실제로 보내지 않고
 * 개발용 메일함(.mail-outbox/outbox.jsonl)과 서버 콘솔에 남긴다.
 */
export async function sendMail(mail: Mail) {
  const key = process.env.RESEND_API_KEY;
  if (!key) {
    if (process.env.NODE_ENV === "production" && process.env.ALLOW_DEV_OUTBOX !== "true")
      throw new Error("RESEND_API_KEY가 설정되지 않았습니다.");
    await mkdir(OUTBOX_DIR, { recursive: true });
    await appendFile(join(OUTBOX_DIR, "outbox.jsonl"), JSON.stringify({ ...mail, at: new Date().toISOString() }) + "\n");
    console.log(`\n[개발 메일함] → ${mail.to}\n제목: ${mail.subject}\n${mail.text}\n`);
    return;
  }
  const resend = new Resend(key);
  const { error } = await resend.emails.send({
    from: process.env.EMAIL_FROM || "Allo <onboarding@resend.dev>",
    to: mail.to,
    subject: mail.subject,
    html: mail.html,
    text: mail.text,
  });
  if (error) {
    console.error("메일 발송 실패", error);
    throw new Error(error.message);
  }
}

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

export function verificationMail(to: string, code: string, purpose: "SIGNUP" | "CHANGE_EMAIL"): Mail {
  const what = purpose === "SIGNUP" ? "회원가입" : "이메일 변경";
  const subject = `[Allo] ${what} 인증번호 ${code}`;
  const text = `Allo ${what} 인증번호는 ${code} 입니다.\n10분 안에 입력해 주세요.\n본인이 요청하지 않았다면 이 메일을 무시하세요.`;
  const html = `<!doctype html><html><body style="margin:0;background:#f8fafc;font-family:-apple-system,'Apple SD Gothic Neo','Malgun Gothic',sans-serif">
<div style="max-width:440px;margin:32px auto;background:#fff;border:1px solid #e2e8f0;border-radius:16px;padding:32px">
  <div style="display:inline-block;width:36px;height:36px;line-height:36px;text-align:center;border-radius:10px;background:#f1f5f9;color:#4338ca;font-weight:800">A</div>
  <h1 style="font-size:18px;margin:20px 0 8px;color:#0f172a">${esc(what)} 인증번호</h1>
  <p style="font-size:14px;color:#475569;margin:0 0 20px">아래 인증번호를 Allo 화면에 입력해 주세요. 10분 동안 유효합니다.</p>
  <div style="font-size:32px;font-weight:700;letter-spacing:8px;color:#4f46e5;background:#eef2ff;border-radius:12px;padding:16px;text-align:center">${esc(code)}</div>
  <p style="font-size:12px;color:#94a3b8;margin:20px 0 0">본인이 요청하지 않았다면 이 메일을 무시하세요.</p>
</div></body></html>`;
  return { to, subject, html, text };
}
