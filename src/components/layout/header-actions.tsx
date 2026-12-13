"use client";

import clsx from "clsx";
import { Bell, LogOut, Settings } from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { logoutAction } from "@/server/actions/auth";
import { unlinkPushOnLogout } from "@/components/notifications/push-sync";

/** 상단 오른쪽: 알림 기록 바로가기와 프로필 메뉴 */
export function HeaderActions({ user, unread }: { user: { name: string; email: string }; unread: number }) {
  const path = usePathname();
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  // 바깥을 누르거나 Esc를 누르면 프로필 메뉴를 닫는다
  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => ref.current && !ref.current.contains(e.target as Node) && setOpen(false);
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  useEffect(() => setOpen(false), [path]);

  return (
    <div className="ml-auto flex shrink-0 items-center gap-1">
      <Link
        href="/notifications"
        className={clsx(
          "relative rounded-lg p-2 hover:bg-slate-100",
          path.startsWith("/notifications") ? "text-brand-600" : "text-slate-500",
        )}
        aria-label={unread > 0 ? `알림 ${unread}개 읽지 않음` : "알림"}
        title="알림"
      >
        <Bell size={19} />
        {unread > 0 && (
          <span className="absolute right-0.5 top-0.5 min-w-4 rounded-full bg-red-500 px-1 text-center text-[10px] font-semibold leading-4 text-white">
            {unread > 99 ? "99+" : unread}
          </span>
        )}
      </Link>

      <div ref={ref} className="relative">
        <button
          onClick={() => setOpen((o) => !o)}
          className="flex size-8 items-center justify-center rounded-full bg-slate-200 text-sm font-semibold text-slate-600 hover:ring-2 hover:ring-slate-300"
          aria-label="프로필 메뉴"
          aria-haspopup="menu"
          aria-expanded={open}
        >
          {user.name.slice(0, 1)}
        </button>
        {open && (
          <div role="menu" className="absolute right-0 top-full z-50 mt-2 w-60 rounded-xl border border-slate-200 bg-white py-1 shadow-lg">
            <div className="border-b border-slate-100 px-4 py-3">
              <p className="truncate text-sm font-medium">{user.name}</p>
              <p className="truncate text-xs text-slate-400">{user.email}</p>
            </div>
            <Link href="/settings" role="menuitem" className="flex items-center gap-2 px-4 py-2 text-sm text-slate-600 hover:bg-slate-50">
              <Settings size={15} /> 설정
            </Link>
            <form
              action={async () => {
                // 같은 브라우저를 다음에 쓰는 사람에게 이 계정의 푸시 알림이 가지 않게 한다
                await unlinkPushOnLogout();
                await logoutAction();
              }}
            >
              <button role="menuitem" className="flex w-full items-center gap-2 px-4 py-2 text-left text-sm text-slate-600 hover:bg-slate-50">
                <LogOut size={15} /> 로그아웃
              </button>
            </form>
          </div>
        )}
      </div>
    </div>
  );
}
