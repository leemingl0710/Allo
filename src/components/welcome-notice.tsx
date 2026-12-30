"use client";

import { X } from "lucide-react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useEffect, useState } from "react";
import { Logo } from "@/components/logo";

const SHOW_MS = 7000;

/** 회원가입 직후(?welcome=1) 화면 위쪽에 환영 알림을 띄운다 */
export function WelcomeNotice({ name }: { name: string }) {
  const params = useSearchParams();
  const path = usePathname();
  const router = useRouter();
  const [open, setOpen] = useState(false);

  useEffect(() => {
    if (params.get("welcome") !== "1") return;
    setOpen(true);
    // 새로고침해도 다시 뜨지 않도록 주소에서 표시를 지운다
    const rest = new URLSearchParams(params);
    rest.delete("welcome");
    router.replace(rest.size ? `${path}?${rest}` : path, { scroll: false });
  }, [params, path, router]);

  // 주소를 바꾸면 위 effect가 다시 돌므로 닫는 타이머는 따로 둔다
  useEffect(() => {
    if (!open) return;
    const t = setTimeout(() => setOpen(false), SHOW_MS);
    return () => clearTimeout(t);
  }, [open]);

  if (!open) return null;
  return (
    <div className="pointer-events-none fixed inset-x-0 top-4 z-[110] flex justify-center px-4">
      <div
        role="status"
        aria-live="polite"
        className="pointer-events-auto flex w-full max-w-md animate-[welcome-in_300ms_var(--ease-soft)] items-start gap-3 rounded-2xl border border-slate-200 bg-white p-4 shadow-pop"
      >
        <Logo size={40} className="shrink-0" />
        <div className="min-w-0 flex-1">
          <p className="font-semibold text-slate-900">회원가입이 완료되었습니다</p>
          <p className="mt-0.5 text-sm text-slate-600">{name}님, Allo에 오신 걸 환영해요! 오늘 할 일부터 시작해 보세요.</p>
          <div className="mt-3 h-1 overflow-hidden rounded-full bg-slate-100 motion-reduce:hidden">
            <div className="h-full origin-left animate-[welcome-bar_7s_linear_forwards] bg-brand-500" />
          </div>
        </div>
        <button onClick={() => setOpen(false)} className="rounded-md p-1 text-slate-400 transition hover:bg-slate-100 hover:text-slate-700 active:scale-90" aria-label="알림 닫기">
          <X className="size-4" />
        </button>
      </div>
    </div>
  );
}
