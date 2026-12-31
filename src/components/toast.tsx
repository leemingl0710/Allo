"use client";

import clsx from "clsx";
import { CircleAlert, CircleCheck } from "lucide-react";
import { useEffect, useLayoutEffect, useRef, useState } from "react";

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

/** 맨 위 레이어의 가장 위로 올린다. 창(showModal)도 같은 레이어에 뜨므로 나중에 열린 쪽이 위에 보인다 */
function raise(el: HTMLElement) {
  // popover를 모르는 브라우저에서는 z-index로만 띄운다
  if (!el.showPopover) return;
  if (el.matches(":popover-open")) el.hidePopover();
  el.showPopover();
}

/**
 * 화면의 이 자리에 토스트가 떠 있는가. 창이 열려 있으면 창 바깥의 토스트는 눌리지 않고 그 뒤의 창 배경이 눌리므로,
 * 토스트를 누른 것을 창 닫기로 받아들이지 않으려고 쓴다.
 */
export function isOverToast(x: number, y: number) {
  return [...document.querySelectorAll("[data-toast]")].some((el) => {
    const r = el.getBoundingClientRect();
    return x >= r.left && x <= r.right && y >= r.top && y <= r.bottom;
  });
}

export function Toaster() {
  const region = useRef<HTMLDivElement>(null);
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
  const lastId = items.at(-1)?.id;
  useLayoutEffect(() => {
    const el = region.current;
    if (!el || lastId === undefined) return;
    raise(el);
    // 토스트가 떠 있는 동안 창이 새로 열리면 그 창보다 위로 다시 올린다
    const opened = new MutationObserver((changes) => {
      if (changes.some((c) => (c.target as Element).matches("dialog[open]"))) raise(el);
    });
    opened.observe(document.body, { subtree: true, attributeFilter: ["open"] });
    return () => opened.disconnect();
  }, [lastId]);
  return (
    <div
      ref={region}
      popover="manual"
      className={clsx(
        // popover의 브라우저 기본 모양(화면 가운데, 흰 배경, 스크롤)을 지운다
        "pointer-events-none fixed inset-auto bottom-4 right-4 z-[100] flex flex-col items-end gap-2 overflow-visible bg-transparent pb-[env(safe-area-inset-bottom)] max-sm:left-4 max-sm:w-auto max-sm:items-center",
        // 모바일에서는 창이 화면 아래에 붙으므로 창의 저장·취소 버튼을 가리지 않게 그 위에 띄운다
        "transition-[bottom] max-sm:[body:has(dialog[open])_&]:bottom-20",
      )}
    >
      {items.map((t) => (
        <div
          key={t.id}
          role="status"
          data-toast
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
