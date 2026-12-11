"use client";

import Link from "next/link";
import { useActionState } from "react";
import { loginAction, signupAction } from "@/server/actions/auth";
import { Button, Field, Input } from "@/components/ui";

export function AuthForm({ mode, notice }: { mode: "login" | "signup"; notice?: string }) {
  const [state, action, pending] = useActionState(mode === "login" ? loginAction : signupAction, undefined);
  return (
    <form action={action} className="space-y-4">
      {notice && <p className="rounded-lg bg-green-50 px-3 py-2 text-sm text-green-700">{notice}</p>}
      {mode === "signup" && (
        <Field label="이름">
          <Input name="name" required maxLength={50} autoComplete="name" />
        </Field>
      )}
      <Field label="이메일">
        <Input name="email" type="email" required autoComplete="email" />
      </Field>
      <Field label="비밀번호" hint={mode === "signup" ? "8자 이상" : undefined}>
        <Input
          name="password"
          type="password"
          required
          minLength={mode === "signup" ? 8 : undefined}
          autoComplete={mode === "signup" ? "new-password" : "current-password"}
        />
      </Field>
      {state?.error && <p className="text-sm text-red-600">{state.error}</p>}
      <Button type="submit" className="w-full" disabled={pending}>
        {pending ? "처리 중…" : mode === "login" ? "로그인" : "회원가입"}
      </Button>
      <p className="text-center text-sm text-slate-500">
        {mode === "login" ? (
          <>
            계정이 없나요? <Link href="/signup" className="font-medium text-brand-600">회원가입</Link>
          </>
        ) : (
          <>
            이미 계정이 있나요? <Link href="/login" className="font-medium text-brand-600">로그인</Link>
          </>
        )}
      </p>
    </form>
  );
}
