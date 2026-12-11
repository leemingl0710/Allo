"use client";

import { useEffect, useState } from "react";

type Toast = { id: number; message: string; kind: "ok" | "error" };
const EVT = "allo:toast";

export function toast(message: string, kind: Toast["kind"] = "ok") {
  window.dispatchEvent(new CustomEvent(EVT, { detail: { message, kind } }));
}

/** 서버 액션 결과를 받아 실패 시 토스트, 성공 여부 반환 */
export function handleResult(res: { ok: boolean; error?: string }, okMessage?: string) {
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
      setTimeout(() => setItems((s) => s.filter((t) => t.id !== id)), 3500);
    };
    window.addEventListener(EVT, on);
    return () => window.removeEventListener(EVT, on);
  }, []);
  return (
    <div className="pointer-events-none fixed bottom-4 right-4 z-[100] flex flex-col gap-2">
      {items.map((t) => (
        <div
          key={t.id}
          role="status"
          className={`pointer-events-auto rounded-lg px-4 py-2.5 text-sm shadow-lg ${
            t.kind === "error" ? "bg-red-600 text-white" : "bg-slate-900 text-white"
          }`}
        >
          {t.message}
        </div>
      ))}
    </div>
  );
}
