"use client";

import Link from "next/link";
import { useActionState, useEffect, useState, useTransition } from "react";
import { loginAction, requestLoginCode } from "@/server/actions/auth";
import { Button, Field, Input } from "@/components/ui";

/** 연달아 누르지 않게 두는 간격. 서버가 새 번호를 보내는 간격(LOGIN_CODE_COOLDOWN_SEC)은 더 길고, 그사이에는 이미 보낸 번호를 쓴다 */
const RESEND_SEC = 60;

/** next: 로그인 뒤 돌아갈 초대 링크(/join/<코드>) */
export function LoginForm({ notice, next }: { notice?: string; next?: string }) {
  const [state, action, pending] = useActionState(loginAction, undefined);
  return (
    <form action={action} className="space-y-4">
      {next && <input type="hidden" name="next" value={next} />}
      {notice && <p className="rounded-lg bg-green-50 px-3 py-2 text-label text-green-700">{notice}</p>}
      <Field label="아이디 또는 이메일">
        <Input name="login" required autoComplete="username" autoCapitalize="none" defaultValue={state?.login} />
      </Field>
      {state?.needsCode && <DeviceCode />}
      <Field label="비밀번호">
        <Input name="password" type="password" required autoComplete="current-password" />
      </Field>
      {state?.error && <p className="animate-fade-down rounded-lg bg-red-50 px-3 py-2 text-label text-red-700">{state.error}</p>}
      <Button type="submit" className="w-full sm:h-10" disabled={pending}>
        {pending ? "처리 중…" : "로그인"}
      </Button>
      <p className="pt-1 text-center text-label text-slate-500">
        계정이 없나요? <Link href={next ? `/signup?invite=${next.split("/").pop()}` : "/signup"} className="font-medium text-brand-600 hover:underline">회원가입</Link>
      </p>
    </form>
  );
}

/** 계정 보호 중에 이 기기를 등록할 인증번호를 받고 입력하는 칸 */
function DeviceCode() {
  const [codeId, setCodeId] = useState("");
  const [error, setError] = useState("");
  const [cooldown, setCooldown] = useState(0);
  const [requesting, startRequest] = useTransition();
  useEffect(() => {
    if (cooldown <= 0) return;
    const t = setTimeout(() => setCooldown(cooldown - 1), 1000);
    return () => clearTimeout(t);
  }, [cooldown]);

  const request = (form: HTMLFormElement | null) =>
    startRequest(async () => {
      const res = await requestLoginCode(form ? String(new FormData(form).get("login")) : "").catch(() => null);
      if (!res?.ok) return setError(res?.error ?? "인증번호를 요청하지 못했습니다. 잠시 후 다시 시도해 주세요.");
      setCodeId(res.data?.id ?? "");
      if (res.data?.down) return setError(`${res.data.down} 이미 받은 인증번호가 있으면 그 번호를 입력해 주세요.`);
      setError("");
      setCooldown(RESEND_SEC);
    });

  return (
    <div className="animate-fade-down space-y-3 rounded-lg border border-slate-200 bg-slate-50 p-3">
      <p className="text-label text-slate-700">
        이 계정은 잠시 보호 중입니다. 계정 이메일로 받은 인증번호를 입력하면 이 기기를 등록하고 로그인합니다.
      </p>
      <Button type="button" variant="secondary" className="w-full" onClick={(e) => request(e.currentTarget.form)} disabled={requesting || cooldown > 0}>
        {requesting ? "요청 중…" : cooldown > 0 ? `인증번호 다시 받기 (${cooldown}초)` : codeId ? "인증번호 다시 받기" : "인증번호 받기"}
      </Button>
      <div aria-live="polite" className="text-label empty:hidden">
        {error ? (
          <p className="text-red-700">{error}</p>
        ) : (
          codeId && <p className="text-slate-600">계정이 있고 보호 중이면 인증번호를 보냈습니다. 10분 안에 입력해 주세요. 최근 5분 안에 보낸 번호가 있으면 새로 보내지 않으니 그 번호를 입력해 주세요. 메일이 안 보이면 스팸함을 확인하고, 그래도 없으면 잠시 후 다시 시도해 주세요.</p>
        )}
      </div>
      <input type="hidden" name="codeId" value={codeId} />
      <Field label="인증번호">
        <Input
          name="code"
          inputMode="numeric"
          autoComplete="one-time-code"
          placeholder="인증번호 6자리"
          onChange={(e) => void (e.target.value = e.target.value.replace(/\D/g, "").slice(0, 6))}
        />
      </Field>
    </div>
  );
}
