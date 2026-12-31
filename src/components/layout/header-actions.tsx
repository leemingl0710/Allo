"use client";

import clsx from "clsx";
import { Bell, LogOut, Plus, Settings } from "lucide-react";
import dynamic from "next/dynamic";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { logoutAction } from "@/server/actions/auth";
import { unlinkPushOnLogout } from "@/components/notifications/push-sync";
import type { EventDialogState } from "@/components/event/event-dialog";
import type { ProjectOption } from "@/components/event/types";
import { toast } from "@/components/toast";
import { EVENTS_CHANGED } from "@/lib/events-changed";
import { endSession } from "@/lib/memo-drafts";
import { arePagesStale, markPagesStale } from "@/lib/stale-pages";

// 일정 창은 rrule까지 가져와 무겁다. 모든 화면에 뜨는 머리글이므로 첫 로딩에서 빼고 따로 불러온다
const loadEventDialog = () => import("@/components/event/event-dialog").then((m) => m.EventDialog);
const EventDialog = dynamic(loadEventDialog, { ssr: false });
/** 화면이 뜨고 이만큼 지나면 미리 받아 둔다. 누르면 바로 열리고, 그사이 새 버전이 배포돼도 열 수 있다 */
const PRELOAD_MS = 2000;

/** 상단 오른쪽: 일정 등록, 알림 기록 바로가기, 프로필 메뉴 */
export function HeaderActions({
  user,
  unread,
  projects,
}: {
  user: { id: string; name: string; email: string };
  unread: number;
  projects: ProjectOption[];
}) {
  const path = usePathname();
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [dialog, setDialog] = useState<EventDialogState | null>(null);
  /** 한 번 연 뒤로는 계속 그려 둔다. 닫힐 때의 움직임이 보이게 */
  const [dialogReady, setDialogReady] = useState(false);
  const [loadingDialog, setLoadingDialog] = useState(false);
  useEffect(() => {
    // 실패하면 누를 때 다시 받는다
    const t = setTimeout(() => void loadEventDialog().catch(() => {}), PRELOAD_MS);
    return () => clearTimeout(t);
  }, []);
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

  // 달력에서 바꾼 내용은 전에 본 화면에 반영되지 않았다. 뒤로 가기는 그 화면을 서버에 묻지 않고 되살리므로 다시 받는다
  useEffect(() => {
    // Next가 화면을 되살린 다음에 새로고침하도록 한 박자 늦춘다
    const onPop = () => setTimeout(() => arePagesStale() && router.refresh());
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, [router]);

  async function openDialog() {
    const from = window.location.pathname;
    setLoadingDialog(true);
    try {
      // 다 받은 뒤에 연다. 받지 못했을 때 그리면 화면 전체가 오류 화면으로 바뀐다
      await loadEventDialog();
    } catch {
      toast("일정 창을 불러오지 못했습니다. 화면을 새로고침한 뒤 다시 시도해 주세요.", "error");
      return;
    } finally {
      setLoadingDialog(false);
    }
    // 받는 사이 다른 화면으로 갔거나 다른 창을 열었으면 그 위에 띄우지 않는다
    if (window.location.pathname !== from || document.querySelector("dialog[open]")) return;
    setDialogReady(true);
    setDialog({ mode: "create" });
  }

  return (
    <div className="ml-auto flex shrink-0 items-center gap-1">
      <button
        onClick={openDialog}
        aria-busy={loadingDialog}
        className="mr-2 flex h-9 items-center gap-1.5 rounded-lg bg-brand-600 px-2.5 text-sm font-medium text-white shadow-control transition hover:bg-brand-700 active:scale-[0.97] aria-busy:cursor-wait aria-busy:opacity-60 sm:px-3.5"
        aria-label="일정 등록"
      >
        <Plus size={16} />
        <span className="max-sm:hidden">일정 등록</span>
      </button>
      {dialogReady && (
        <EventDialog
          state={dialog}
          onClose={() => setDialog(null)}
          // 달력은 일정을 직접 불러오므로 다시 불러오게 알리고, 화면 전체는 다시 계산하지 않는다
          onSaved={() => {
            window.dispatchEvent(new Event(EVENTS_CHANGED));
            if (path === "/calendar") markPagesStale(router.refresh);
          }}
          skipRefresh={path === "/calendar"}
          projects={projects}
        />
      )}
      <Link
        href="/notifications"
        prefetch={false} // 이유는 사이드바 메뉴와 같다
        className={clsx(
          "group relative flex size-9 items-center justify-center rounded-lg transition hover:bg-slate-100 active:scale-95",
          path.startsWith("/notifications") ? "bg-slate-100 text-brand-600" : "text-slate-500 hover:text-slate-800",
        )}
        aria-label={unread > 0 ? `알림 ${unread}개 읽지 않음` : "알림"}
        title="알림"
      >
        <Bell size={18} className="origin-top transition-transform duration-300 ease-(--ease-spring) group-hover:rotate-12" />
        {unread > 0 && (
          // 숫자가 바뀔 때마다 새로 그려 톡 튀어나오게 한다
          <span
            key={unread}
            className="absolute right-0 top-0 min-w-4 animate-pop rounded-full bg-red-600 px-1 text-center text-[10px] font-semibold leading-4 text-white tabular-nums ring-2 ring-white"
          >
            {unread > 99 ? "99+" : unread}
          </span>
        )}
      </Link>

      <div ref={ref} className="relative ml-1">
        <button
          onClick={() => setOpen((o) => !o)}
          className="flex size-8 items-center justify-center rounded-full bg-brand-100 text-label font-semibold text-brand-800 transition hover:ring-3 hover:ring-brand-500/20 active:scale-95"
          aria-label="프로필 메뉴"
          aria-haspopup="menu"
          aria-expanded={open}
        >
          {user.name.slice(0, 1)}
        </button>
        {/* 닫힐 때도 움직임이 보이게 늘 그려 두고 숨긴다. invisible이라 닫힌 동안에는 초점도 가지 않는다 */}
          <div
            role="menu"
            className={clsx(
              "absolute right-0 top-full z-50 mt-2 w-60 origin-top-right rounded-xl border border-slate-200 bg-white p-1 shadow-pop transition-[opacity,translate,scale,visibility] duration-200",
              !open && "invisible -translate-y-1 scale-95 opacity-0",
            )}
          >
            <div className="mb-1 border-b border-slate-100 px-3 py-2.5">
              <p className="truncate text-sm font-medium">{user.name}</p>
              <p className="truncate text-xs text-slate-400">{user.email}</p>
            </div>
            <Link href="/settings" prefetch={false} role="menuitem" className="flex h-9 items-center gap-2.5 rounded-md px-3 text-sm text-slate-700 transition-colors hover:bg-slate-100">
              <Settings size={15} /> 설정
            </Link>
            <form
              action={async () => {
                // 같은 브라우저를 다음에 쓰는 사람에게 이 계정의 푸시 알림이 가지 않게 한다
                await unlinkPushOnLogout();
                await endSession(user.id, logoutAction);
              }}
            >
              <button role="menuitem" className="flex h-9 w-full items-center gap-2.5 rounded-md px-3 text-left text-sm text-slate-700 transition-colors hover:bg-slate-100">
                <LogOut size={15} /> 로그아웃
              </button>
            </form>
          </div>
      </div>
    </div>
  );
}
