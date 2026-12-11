"use client";

import clsx from "clsx";
import { Bell, CalendarDays, Home, LogOut, Menu, NotebookPen, Plus, Repeat, Settings, Trash2, Users, X } from "lucide-react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useState } from "react";
import { logoutAction } from "@/server/actions/auth";
import { deleteProject } from "@/server/actions/projects";
import { ColorDot } from "@/components/ui";
import { handleResult } from "@/components/toast";
import { ProjectFormModal } from "@/components/project/project-form";
import type { Role } from "@/lib/permissions";

type P = { id: string; name: string; color: string; role: Role; memberCount: number };

const NAV = [
  { href: "/today", label: "오늘", icon: Home },
  { href: "/calendar", label: "달력", icon: CalendarDays },
  { href: "/routines", label: "루틴", icon: Repeat },
  { href: "/memos", label: "메모", icon: NotebookPen },
  { href: "/notifications", label: "알림", icon: Bell },
  { href: "/settings", label: "설정", icon: Settings },
];

export function Sidebar({ user, projects, unread }: { user: { name: string; email: string }; projects: P[]; unread: number }) {
  const path = usePathname();
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [creating, setCreating] = useState(false);

  async function remove(p: P) {
    if (!confirm(`'${p.name}' 프로젝트를 삭제할까요?\n프로젝트의 일정·할 일·메모가 모두 삭제됩니다.`)) return;
    if (handleResult(await deleteProject(p.id), "프로젝트를 삭제했습니다.") && path.startsWith(`/projects/${p.id}`))
      router.push("/today");
  }

  return (
    <>
      <button
        className="fixed left-3 top-3 z-40 rounded-lg p-2 text-slate-600 hover:bg-slate-100 md:hidden"
        onClick={() => setOpen(true)}
        aria-label="메뉴 열기"
      >
        <Menu size={20} />
      </button>
      {open && <div className="fixed inset-0 z-40 bg-slate-900/30 md:hidden" onClick={() => setOpen(false)} />}
      <aside
        className={clsx(
          "fixed inset-y-0 left-0 z-50 flex w-72 max-w-[85vw] shrink-0 md:w-64 flex-col border-r border-slate-200 bg-white transition-transform md:static md:translate-x-0",
          open ? "translate-x-0" : "-translate-x-full",
        )}
        onClick={(e) => (e.target as HTMLElement).closest("a") && setOpen(false)}
      >
        <div className="flex h-14 items-center justify-between px-4">
          <Link href="/today" className="flex items-center gap-2 font-bold">
            <span className="flex size-7 items-center justify-center rounded-lg bg-brand-600 text-sm text-white">A</span>
            Allo
          </Link>
          <button className="p-1 text-slate-400 md:hidden" onClick={() => setOpen(false)} aria-label="메뉴 닫기">
            <X size={18} />
          </button>
        </div>
        <nav className="space-y-0.5 px-2">
          {NAV.map(({ href, label, icon: Icon }) => (
            <Link
              key={href}
              href={href}
              className={clsx(
                "flex items-center gap-2.5 rounded-lg px-3 py-2 text-sm",
                path.startsWith(href) ? "bg-brand-50 font-medium text-brand-700" : "text-slate-600 hover:bg-slate-50",
              )}
            >
              <Icon size={17} />
              <span className="flex-1">{label}</span>
              {href === "/notifications" && unread > 0 && (
                <span className="rounded-full bg-red-500 px-1.5 text-[11px] font-semibold text-white">{unread > 99 ? "99+" : unread}</span>
              )}
            </Link>
          ))}
        </nav>

        <div className="mt-5 flex items-center justify-between px-5">
          <span className="text-xs font-semibold uppercase tracking-wide text-slate-400">프로젝트</span>
          <button onClick={() => setCreating(true)} className="rounded p-0.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700" aria-label="프로젝트 추가">
            <Plus size={16} />
          </button>
        </div>
        <ul className="mt-1 min-h-0 flex-1 space-y-0.5 overflow-y-auto px-2 pb-2">
          {projects.length === 0 && (
            <li>
              <button onClick={() => setCreating(true)} className="w-full rounded-lg px-3 py-2 text-left text-sm text-slate-400 hover:bg-slate-50">
                + 첫 프로젝트 만들기
              </button>
            </li>
          )}
          {projects.map((p) => (
            <li key={p.id} className="group relative">
              <Link
                href={`/projects/${p.id}`}
                className={clsx(
                  "flex items-center gap-2.5 rounded-lg px-3 py-2 pr-8 text-sm",
                  path.startsWith(`/projects/${p.id}`) ? "bg-slate-100 font-medium" : "text-slate-600 hover:bg-slate-50",
                )}
              >
                <ColorDot color={p.color} />
                <span className="flex-1 truncate">{p.name}</span>
                {p.memberCount > 1 && <Users size={13} className="text-slate-400" aria-label="공유 프로젝트" />}
              </Link>
              {p.role === "OWNER" && (
                <button
                  onClick={() => remove(p)}
                  className="absolute right-1.5 top-1/2 -translate-y-1/2 rounded p-1.5 text-slate-300 hover:bg-red-50 hover:text-red-600 md:hidden md:group-hover:block md:text-slate-400"
                  aria-label={`${p.name} 삭제`}
                >
                  <Trash2 size={14} />
                </button>
              )}
            </li>
          ))}
        </ul>

        <div className="flex items-center gap-2 border-t border-slate-200 p-3">
          <div className="flex size-8 items-center justify-center rounded-full bg-slate-200 text-sm font-semibold text-slate-600">
            {user.name.slice(0, 1)}
          </div>
          <div className="min-w-0 flex-1">
            <p className="truncate text-sm font-medium">{user.name}</p>
            <p className="truncate text-xs text-slate-400">{user.email}</p>
          </div>
          <form action={logoutAction}>
            <button className="rounded p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700" aria-label="로그아웃" title="로그아웃">
              <LogOut size={16} />
            </button>
          </form>
        </div>
      </aside>
      <ProjectFormModal open={creating} onClose={() => setCreating(false)} />
    </>
  );
}
