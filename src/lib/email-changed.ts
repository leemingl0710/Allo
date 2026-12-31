import "server-only";
import { db } from "@/lib/db";
import { esc, sendMail, sendsRealMail, type Mail } from "@/lib/email";
import { countTotalMail } from "@/lib/rate-limit";

/** 메일에 적을 새 주소: 본인은 알아보되 전체 주소는 드러나지 않게 앞 두 글자와 도메인만 남긴다 */
export function maskEmail(email: string) {
  const at = email.lastIndexOf("@");
  return `${email.slice(0, Math.min(2, at - 1))}***${email.slice(at)}`;
}

/** 이메일을 바꾼 뒤 이전 주소로 보내는 안내 */
export function emailChangedMail(to: string, newEmail: string): Mail {
  const masked = maskEmail(newEmail);
  const lines = [
    `Allo 계정의 이메일이 ${masked}(으)로 바뀌었습니다. 이제 이 주소로는 로그인할 수 없고, 아이디가 있다면 아이디로는 그대로 로그인할 수 있습니다.`,
    "본인이 바꿨다면 이 메일을 무시하세요.",
    "본인이 바꾸지 않았다면 바로 로그인해 설정에서 비밀번호를 바꾸고(다른 기기는 모두 로그아웃됩니다) 이메일을 이 주소로 되돌려 주세요. 로그인할 수 없으면 서비스 관리자에게 이 메일을 보여 주고 문의해 주세요.",
  ];
  const html = `<!doctype html><html><body style="margin:0;background:#f8fafc;font-family:-apple-system,'Apple SD Gothic Neo','Malgun Gothic',sans-serif">
<div style="max-width:440px;margin:32px auto;background:#fff;border:1px solid #e2e8f0;border-radius:16px;padding:32px">
  <h1 style="font-size:18px;margin:0 0 16px;color:#0f172a">계정 이메일이 바뀌었습니다</h1>
${lines.map((l) => `  <p style="font-size:14px;line-height:1.6;color:#475569;margin:0 0 12px">${esc(l)}</p>`).join("\n")}
</div></body></html>`;
  return { to, subject: "[Allo] 계정 이메일이 바뀌었습니다", html, text: lines.join("\n") };
}

/** 이전 주소로 안내를 보낸다. 이메일은 이미 바뀌었으므로 실패해도 기록만 남긴다 */
export async function notifyEmailChanged(oldEmail: string, newEmail: string) {
  try {
    if (sendsRealMail()) await countTotalMail(db); // 하루 발송량에 함께 센다
    await sendMail(emailChangedMail(oldEmail, newEmail));
  } catch {
    console.error("이메일 변경 안내 메일을 보내지 못했습니다");
  }
}
