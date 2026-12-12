"use client";

import clsx from "clsx";
import Link from "next/link";
import { useActionState, useEffect, useState } from "react";
import { requestSignupCode, signupAction, verifySignupCode } from "@/server/actions/auth";
import { Button, Field, Input } from "@/components/ui";

type Step = "email" | "code" | "profile";
const COOLDOWN = 60;

export function SignupFlow() {
  const [step, setStep] = useState<Step>("email");
  const [email, setEmail] = useState("");
  const [code, setCode] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [cooldown, setCooldown] = useState(0);
  const [state, finish, finishing] = useActionState(signupAction, undefined);

  useEffect(() => {
    if (cooldown <= 0) return;
    const t = setTimeout(() => setCooldown((c) => c - 1), 1000);
    return () => clearTimeout(t);
  }, [cooldown]);

  // 가입 단계에서 인증번호 문제(만료 등)가 나면 인증 단계로 되돌린다
  useEffect(() => {
    if (state?.error?.includes("인증번호")) {
      setError(state.error);
      setStep("code");
    }
  }, [state]);

  async function sendCode(e?: React.FormEvent) {
    e?.preventDefault();
    setBusy(true);
    setError(null);
    const res = await requestSignupCode(email);
    setBusy(false);
    if (!res.ok) return setError(res.error);
    setCode("");
    setStep("code");
    setCooldown(COOLDOWN);
  }

  async function confirmCode(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    const res = await verifySignupCode(email, code);
    setBusy(false);
    if (!res.ok) return setError(res.error);
    setStep("profile");
  }

  return (
    <div className="space-y-5">
      <ol className="flex items-center gap-2 text-xs" aria-label="가입 단계">
        {(["email", "code", "profile"] as Step[]).map((s, i) => {
          const idx = ["email", "code", "profile"].indexOf(step);
          return (
            <li key={s} className="flex flex-1 items-center gap-2">
              <span
                className={clsx(
                  "flex size-6 shrink-0 items-center justify-center rounded-full font-semibold",
                  i <= idx ? "bg-brand-600 text-white" : "bg-slate-100 text-slate-400",
                )}
              >
                {i + 1}
              </span>
              <span className={clsx("whitespace-nowrap", i === idx ? "font-medium text-slate-800" : "text-slate-400")}>
                {["이메일", "인증", "정보 입력"][i]}
              </span>
              {i < 2 && <span className="h-px flex-1 bg-slate-200" />}
            </li>
          );
        })}
      </ol>

      {step === "email" && (
        <form onSubmit={sendCode} className="space-y-4">
          <Field label="이메일">
            <Input type="email" value={email} onChange={(e) => setEmail(e.target.value)} required autoComplete="email" autoFocus />
          </Field>
          {error && <p className="text-sm text-red-600">{error}</p>}
          <Button type="submit" className="w-full" disabled={busy}>
            {busy ? "보내는 중…" : "인증번호 받기"}
          </Button>
        </form>
      )}

      {step === "code" && (
        <form onSubmit={confirmCode} className="space-y-4">
          <p className="text-sm text-slate-600">
            <b className="break-all">{email}</b>(으)로 보낸 6자리 인증번호를 입력하세요. 10분 동안 유효합니다.
          </p>
          <Field label="인증번호">
            <Input
              value={code}
              onChange={(e) => setCode(e.target.value.replace(/\D/g, "").slice(0, 6))}
              inputMode="numeric"
              autoComplete="one-time-code"
              pattern="\d{6}"
              maxLength={6}
              required
              autoFocus
              className="text-center text-lg tracking-[0.5em]"
            />
          </Field>
          {error && <p className="text-sm text-red-600">{error}</p>}
          <Button type="submit" className="w-full" disabled={busy || code.length !== 6}>
            {busy ? "확인 중…" : "확인"}
          </Button>
          <div className="flex justify-between text-sm">
            <button type="button" className="text-slate-500 hover:text-slate-800" onClick={() => { setStep("email"); setError(null); }}>
              이메일 변경
            </button>
            <button type="button" className="text-brand-600 disabled:text-slate-400" disabled={cooldown > 0 || busy} onClick={() => sendCode()}>
              {cooldown > 0 ? `다시 보내기 (${cooldown}초)` : "인증번호 다시 보내기"}
            </button>
          </div>
          <p className="text-xs text-slate-400">메일이 안 보이면 스팸함을 확인해 주세요.</p>
        </form>
      )}

      {step === "profile" && (
        <form action={finish} className="space-y-4">
          <p className="flex items-center gap-1.5 rounded-lg bg-green-50 px-3 py-2 text-sm text-green-700">
            ✓ <span className="break-all">{email}</span> 인증 완료
          </p>
          <input type="hidden" name="email" value={email} />
          <input type="hidden" name="code" value={code} />
          <Field label="이름">
            <Input name="name" required maxLength={50} autoComplete="name" autoFocus />
          </Field>
          <Field label="비밀번호" hint="8자 이상">
            <Input name="password" type="password" required minLength={8} autoComplete="new-password" />
          </Field>
          {state?.error && <p className="text-sm text-red-600">{state.error}</p>}
          <Button type="submit" className="w-full" disabled={finishing}>
            {finishing ? "처리 중…" : "가입 완료"}
          </Button>
        </form>
      )}

      <p className="text-center text-sm text-slate-500">
        이미 계정이 있나요? <Link href="/login" className="font-medium text-brand-600">로그인</Link>
      </p>
    </div>
  );
}
