"use client";

import clsx from "clsx";
import { CircleAlert, CircleCheck } from "lucide-react";
import { useEffect, useState } from "react";

type Toast = { id: number; message: string; kind: "ok" | "error"; leaving?: boolean };
const SHOW_MS = 3500;
/** 사라지는 움직임 시간. globals.css의 --duration-base와 맞춘다 */
const LEAVE_MS = 200;
const EVT = "allo:toast";

export function toast(message: string, kind: Toast["kind"] = "ok") {
  window.dispatchEvent(new CustomEvent(EVT, { detail: { message, kind } }));
}

/** 서버 액션 결과를 받아 실패 시 토스트, 성공 여부 반환 */
export function handleResult(res: { ok: boolean; error?: string } | undefined, okMessage?: string) {
  // 로그인이 끝나 다른 화면으로 옮겨 가는 중이면 결과가 없다
  if (!res) return false;
  if (!res.ok) toast(res.error ?? "오류가 발생했습니다.", "error");
  else if (okMessage) toast(okMessage);
  return res.ok;
}

export function Toaster() {
  const [items, setItems] = useState<Toast[]>([]);
  useEffect(() => {
    let seq = 0;
    const on = (e: Event) => {
      const { message, kind } = (e as CustomEvent).detail;
      const id = ++seq;
      setItems((s) => [...s, { id, message, kind }]);
      setTimeout(() => setItems((s) => s.map((t) => (t.id === id ? { ...t, leaving: true } : t))), SHOW_MS - LEAVE_MS);
      setTimeout(() => setItems((s) => s.filter((t) => t.id !== id)), SHOW_MS);
    };
    window.addEventListener(EVT, on);
    return () => window.removeEventListener(EVT, on);
  }, []);
  return (
    <div className="pointer-events-none fixed bottom-4 right-4 z-[100] flex flex-col items-end gap-2 pb-[env(safe-area-inset-bottom)] max-sm:left-4 max-sm:items-center">
      {items.map((t) => (
        <div
          key={t.id}
          role="status"
          className={clsx(
            "pointer-events-auto flex max-w-sm items-start gap-2 rounded-lg px-3.5 py-2.5 text-sm font-medium text-white shadow-pop",
            t.kind === "error" ? "bg-red-700" : "bg-slate-900",
            t.leaving ? "animate-toast-out" : "animate-toast-in",
          )}
        >
          {t.kind === "error" ? (
            <CircleAlert size={16} className="mt-[3px] shrink-0 text-red-200" aria-hidden />
          ) : (
            <CircleCheck size={16} className="mt-[3px] shrink-0 text-green-400" aria-hidden />
          )}
          <span className="min-w-0 break-words">{t.message}</span>
        </div>
      ))}
    </div>
  );
}
