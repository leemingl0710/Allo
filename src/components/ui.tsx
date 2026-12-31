"use client";

import clsx, { type ClassValue } from "clsx";
import { extendTailwindMerge } from "tailwind-merge";
import { X } from "lucide-react";
import { useEffect, useRef, useState, type ButtonHTMLAttributes, type InputHTMLAttributes, type ReactNode, type SelectHTMLAttributes, type TextareaHTMLAttributes } from "react";
import { isOverToast } from "@/components/toast";

// globals.css @theme에 더한 이름을 알려 줘야 text-label과 text-white 같은 조합을 서로 다른 종류로 본다
const twMerge = extendTailwindMerge({ extend: { theme: { text: ["label"], shadow: ["control", "card", "raised", "pop", "modal"] } } });
const cn = (...c: ClassValue[]) => twMerge(clsx(c));

type Variant = "primary" | "secondary" | "ghost" | "danger";
const variants: Record<Variant, string> = {
  primary: "bg-brand-600 text-white shadow-control hover:bg-brand-700 disabled:bg-brand-600/45 disabled:shadow-none",
  secondary: "border border-slate-200 bg-white text-slate-700 shadow-control hover:border-slate-300 hover:bg-slate-50 disabled:border-slate-200 disabled:bg-slate-50 disabled:text-slate-400 disabled:shadow-none",
  ghost: "text-slate-600 hover:bg-slate-100 hover:text-slate-900 disabled:text-slate-400",
  danger: "bg-red-600 text-white shadow-control hover:bg-red-700 disabled:bg-red-600/45 disabled:shadow-none",
};

export function Button({
  variant = "primary",
  size = "md",
  className,
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: Variant; size?: "sm" | "md" }) {
  return (
    <button
      className={cn(
        "inline-flex items-center justify-center gap-1.5 whitespace-nowrap rounded-lg font-medium transition enabled:active:scale-[0.97] disabled:cursor-not-allowed [&_svg]:shrink-0",
        size === "sm" ? "h-8 px-3 text-label" : "h-10 px-4 text-sm sm:h-9",
        variants[variant],
        className,
      )}
      {...props}
    />
  );
}

const field =
  "w-full rounded-lg border border-slate-200 bg-white px-3 text-base shadow-control outline-none transition placeholder:text-slate-400 hover:border-slate-300 focus:border-brand-500 focus:ring-3 focus:ring-brand-500/15 disabled:bg-slate-50 disabled:text-slate-500 disabled:hover:border-slate-200 sm:text-sm";

export function Input({ className, ...props }: InputHTMLAttributes<HTMLInputElement>) {
  return <input className={cn(field, "h-10 sm:h-9", className)} {...props} />;
}
export function Textarea({ className, ...props }: TextareaHTMLAttributes<HTMLTextAreaElement>) {
  return <textarea className={cn(field, "py-2", className)} {...props} />;
}
export function Select({ className, ...props }: SelectHTMLAttributes<HTMLSelectElement>) {
  return <select className={cn(field, "select-chevron h-10 pr-8 sm:h-9", className)} {...props} />;
}

export function Field({ label, children, hint }: { label: string; children: ReactNode; hint?: string }) {
  return (
    <label className="block space-y-1.5">
      <span className="block text-label font-medium text-slate-700">{label}</span>
      {children}
      {hint && <span className="block text-xs text-slate-400">{hint}</span>}
    </label>
  );
}

export function Badge({ className, children, style }: { className?: string; children: ReactNode; style?: React.CSSProperties }) {
  return (
    <span className={cn("inline-flex shrink-0 items-center whitespace-nowrap rounded-md px-1.5 py-0.5 text-xs font-medium", className)} style={style}>
      {children}
    </span>
  );
}

export function Card({ className, children }: { className?: string; children: ReactNode }) {
  return <div className={cn("rounded-xl border border-slate-200 bg-white shadow-card", className)}>{children}</div>;
}

export function Empty({ children }: { children: ReactNode }) {
  return <p className="animate-fade-in py-10 text-center text-sm text-slate-400">{children}</p>;
}

/** 모든 화면의 맨 위: 제목 · 설명 · 오른쪽 버튼 */
export function PageHeader({ title, description, eyebrow, actions }: { title: ReactNode; description?: ReactNode; eyebrow?: ReactNode; actions?: ReactNode }) {
  return (
    <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-3">
      <div className="min-w-0 flex-1">
        {eyebrow && <p className="mb-0.5 text-label text-slate-500 tabular-nums">{eyebrow}</p>}
        <h1 className="break-words text-xl font-semibold text-slate-900">{title}</h1>
        {description && <p className="mt-1 whitespace-pre-wrap break-words text-sm text-slate-500">{description}</p>}
      </div>
      {actions}
    </div>
  );
}

/** 불러오는 동안 자리를 채우는 회색 조각. 크기는 className으로 정한다 */
export function Skeleton({ className }: { className?: string }) {
  return (
    <div className={cn("relative h-4 overflow-hidden rounded-md bg-slate-100", className)}>
      <div className="absolute inset-0 animate-shimmer bg-linear-to-r from-transparent via-white/70 to-transparent" />
    </div>
  );
}

/** 닫히는 움직임 시간. globals.css의 --duration-base와 맞춘다 */
const CLOSE_MS = 200;

export function Modal({
  open,
  onClose,
  title,
  children,
  wide,
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  children: ReactNode;
  wide?: boolean;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const openRef = useRef(open);
  // 닫히는 동안에는 부모가 내용을 비워도(children이 null) 마지막 내용을 그대로 보여 준다.
  // session: 닫히는 도중 다시 열어도 이전 입력값이 남지 않게 열 때마다 내용을 새로 만든다.
  const last = useRef({ title, children });
  const [wasOpen, setWasOpen] = useState(open);
  const [closing, setClosing] = useState(false);
  const [session, setSession] = useState(0);
  if (open !== wasOpen) {
    setWasOpen(open);
    setClosing(!open);
    if (open) setSession((n) => n + 1);
  }
  useEffect(() => {
    if (open) last.current = { title, children };
  });
  useEffect(() => {
    if (!closing) return;
    const t = setTimeout(() => setClosing(false), CLOSE_MS);
    return () => clearTimeout(t);
  }, [closing]);
  const view = open ? { title, children } : last.current;
  useEffect(() => {
    openRef.current = open;
    const d = ref.current;
    if (!d) return;
    if (open && !d.open) d.showModal();
    if (!open && d.open) d.close();
  }, [open]);
  return (
    <dialog
      ref={ref}
      // 닫히는 동안 버튼이 다시 눌려 두 번 저장되지 않게 한다
      inert={!open}
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
      // 브라우저가 취소할 수 없는 cancel로 창을 강제로 닫았는데 onClose가 닫기를 거부했다면(저장 중 등) 다시 띄워 상태를 맞춘다.
      onClose={() => {
        setTimeout(() => {
          const d = ref.current;
          if (d && openRef.current && !d.open) d.showModal();
        });
      }}
      onClick={(e) => e.target === ref.current && !isOverToast(e.clientX, e.clientY) && onClose()}
      className={clsx(
        "allo-dialog m-auto max-h-[90dvh] w-[calc(100%-2rem)] overflow-y-auto overscroll-contain rounded-2xl p-0 text-slate-900 shadow-modal",
        "max-sm:mb-0 max-sm:w-full max-sm:max-w-none max-sm:rounded-b-none",
        wide ? "sm:max-w-2xl" : "sm:max-w-lg",
      )}
    >
      {(open || closing) && (
        <div key={session} className="p-5 pb-[max(1.25rem,env(safe-area-inset-bottom))]">
          <div className="sticky top-0 z-10 -mx-5 -mt-5 mb-5 flex items-center justify-between border-b border-slate-100 bg-white px-5 py-3.5">
            <h2 className="text-base font-semibold">{view.title}</h2>
            <button onClick={onClose} className="-mr-1.5 rounded-md p-1.5 text-slate-400 transition hover:bg-slate-100 hover:text-slate-700 active:scale-90" aria-label="닫기">
              <X size={18} />
            </button>
          </div>
          {view.children}
        </div>
      )}
    </dialog>
  );
}

export function ColorDot({ color, className }: { color: string; className?: string }) {
  return <span className={clsx("inline-block size-2.5 shrink-0 rounded-full", className)} style={{ background: color }} />;
}

export function ProgressBar({ value }: { value: number }) {
  return (
    <div className="h-1.5 w-full overflow-hidden rounded-full bg-slate-100">
      {/* 너비 대신 위치를 옮긴다 (레이아웃 계산이 없어 끊기지 않는다) */}
      <div className="h-full animate-fill-bar rounded-full bg-brand-600 transition-transform duration-500" style={{ transform: `translateX(${value - 100}%)` }} />
    </div>
  );
}

/** 목록·카드의 보조 정보(프로젝트·일정·담당자 이름): 모바일에서는 한 줄로 말줄임, 넓은 화면에서는 줄바꿈하며 칸을 넘지 않는다 */
export const metaText = "min-w-0 max-w-full wrap-anywhere max-sm:truncate";

/** 모달 안 하단 버튼 영역: 스크롤해도 아래에 붙어 있음 */
export const modalFooter =
  "sticky bottom-0 z-10 -mx-5 -mb-5 flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 bg-white px-5 py-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]";
