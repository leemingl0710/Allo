"use client";

import Link from "next/link";
import { useActionState } from "react";
import { loginAction } from "@/server/actions/auth";
import { Button, Field, Input } from "@/components/ui";

/** next: 로그인 뒤 돌아갈 초대 링크(/join/<코드>) */
export function LoginForm({ notice, next }: { notice?: string; next?: string }) {
  const [state, action, pending] = useActionState(loginAction, undefined);
  return (
    <form action={action} className="space-y-4">
      {next && <input type="hidden" name="next" value={next} />}
      {notice && <p className="rounded-lg bg-green-50 px-3 py-2 text-sm text-green-700">{notice}</p>}
      <Field label="아이디 또는 이메일">
        <Input name="login" required autoComplete="username" autoCapitalize="none" />
      </Field>
      <Field label="비밀번호">
        <Input name="password" type="password" required autoComplete="current-password" />
      </Field>
      {state?.error && <p className="text-sm text-red-600">{state.error}</p>}
      <Button type="submit" className="w-full" disabled={pending}>
        {pending ? "처리 중…" : "로그인"}
      </Button>
      <p className="text-center text-sm text-slate-500">
        계정이 없나요? <Link href={next ? `/signup?invite=${next.split("/").pop()}` : "/signup"} className="font-medium text-brand-600">회원가입</Link>
      </p>
    </form>
  );
}
