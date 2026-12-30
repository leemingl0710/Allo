"use client";

import clsx from "clsx";
import { CalendarDays, Home, Menu, NotebookPen, Plus, Repeat, Settings, Trash2, Users, X } from "lucide-react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useState } from "react";
import { deleteProject } from "@/server/actions/projects";
import { ColorDot } from "@/components/ui";
import { Logo } from "@/components/logo";
import { handleResult } from "@/components/toast";
import { ProjectFormModal } from "@/components/project/project-form";
import type { Role } from "@/lib/permissions";

type P = { id: string; name: string; color: string; role: Role; memberCount: number };

const NAV = [
  { href: "/today", label: "오늘", icon: Home },
  { href: "/calendar", label: "달력", icon: CalendarDays },
  { href: "/routines", label: "루틴", icon: Repeat },
  { href: "/memos", label: "메모", icon: NotebookPen },
  { href: "/settings", label: "설정", icon: Settings },
];

/**
 * 지금 화면을 가리키는 배경. 항목 높이(36px)와 간격(2px)이 일정하므로 순서만으로 자리를 정하고,
 * 화면을 옮기면 새 자리로 미끄러진다. 해당하는 항목이 없으면(-1) 제자리에서 사라진다.
 */
function ActiveMarker({ index }: { index: number }) {
  const [at, setAt] = useState(Math.max(index, 0));
  if (index >= 0 && index !== at) setAt(index);
  return (
    <span
      aria-hidden
      className={clsx(
        "pointer-events-none absolute inset-x-2 top-0 h-9 rounded-lg border border-slate-200 bg-white shadow-control transition duration-300",
        index < 0 && "opacity-0",
      )}
      style={{ transform: `translateY(${at * 38}px)` }}
    />
  );
}

export function Sidebar({ projects }: { projects: P[] }) {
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
        className="fixed left-3 top-3 z-40 rounded-lg p-2 text-slate-600 transition hover:bg-slate-100 active:scale-95 md:hidden"
        onClick={() => setOpen(true)}
        aria-label="메뉴 열기"
      >
        <Menu size={20} />
      </button>
      <div
        aria-hidden
        className={clsx("fixed inset-0 z-40 bg-slate-900/40 transition-opacity duration-300 md:hidden", !open && "pointer-events-none opacity-0")}
        onClick={() => setOpen(false)}
      />
      <aside
        className={clsx(
          "fixed inset-y-0 left-0 z-50 flex w-72 max-w-[85vw] shrink-0 md:w-60 flex-col border-r border-slate-200 bg-slate-50 transition-[translate,visibility] duration-300 md:static md:translate-x-0",
          open ? "translate-x-0 max-md:shadow-modal" : "-translate-x-full max-md:invisible",
        )}
        onClick={(e) => (e.target as HTMLElement).closest("a") && setOpen(false)}
      >
        <div className="flex h-14 shrink-0 items-center justify-between px-4">
          <Link href="/today" prefetch={false} className="flex items-center gap-2 rounded-md text-base font-semibold tracking-tight">
            <Logo size={28} />
            Allo
          </Link>
          <button className="rounded-md p-1.5 text-slate-400 transition hover:bg-slate-200/60 active:scale-90 md:hidden" onClick={() => setOpen(false)} aria-label="메뉴 닫기">
            <X size={18} />
          </button>
        </div>
        <nav className="relative space-y-0.5 px-2">
          <ActiveMarker index={NAV.findIndex(({ href }) => path.startsWith(href))} />
          {NAV.map(({ href, label, icon: Icon }) => (
            <Link
              key={href}
              href={href}
              // 미리 불러오면 화면 뼈대(loading)까지 서버가 그리느라 응답이 늦어지고, 로그아웃 직후 도착한 응답이 세션 쿠키를 되살릴 수 있다
              prefetch={false}
              aria-current={path.startsWith(href) ? "page" : undefined}
              className={clsx(
                "relative flex h-9 items-center gap-2.5 rounded-lg px-3 text-sm font-medium transition-colors",
                path.startsWith(href) ? "text-slate-900 [&>svg]:text-brand-600" : "text-slate-600 hover:bg-slate-200/50 hover:text-slate-900 [&>svg]:text-slate-400",
              )}
            >
              <Icon size={16} className="shrink-0 transition-colors" />
              <span className="flex-1">{label}</span>
            </Link>
          ))}
        </nav>

        <div className="mt-6 flex items-center justify-between pl-5 pr-3.5">
          <span className="text-xs font-medium text-slate-500">프로젝트</span>
          <button onClick={() => setCreating(true)} className="rounded-md p-1 text-slate-400 transition hover:bg-slate-200/60 hover:text-slate-700 active:scale-90" aria-label="프로젝트 추가">
            <Plus size={16} />
          </button>
        </div>
        <div className="mt-1 min-h-0 flex-1 overflow-y-auto pb-2">
        <ul className="relative space-y-0.5 px-2">
          {/* li 순서에 끼지 않게 첫 항목 위에 겹쳐 둔다 */}
          <li aria-hidden className="absolute inset-x-0 top-0">
            <ActiveMarker index={projects.findIndex((p) => path.startsWith(`/projects/${p.id}`))} />
          </li>
          {projects.length === 0 && (
            <li>
              <button onClick={() => setCreating(true)} className="h-9 w-full rounded-lg border border-dashed border-slate-300 px-3 text-left text-label text-slate-500 transition hover:border-slate-400 hover:bg-white hover:text-slate-700">
                + 첫 프로젝트 만들기
              </button>
            </li>
          )}
          {projects.map((p) => (
            <li key={p.id} className="group relative">
              <Link
                href={`/projects/${p.id}`}
                prefetch={false} // 위 메뉴와 같은 이유. 프로젝트 수만큼 요청이 나가던 것도 없앤다
                className={clsx(
                  "relative flex h-9 items-center gap-2.5 rounded-lg pl-3.5 pr-9 text-sm transition-colors",
                  path.startsWith(`/projects/${p.id}`) ? "font-medium text-slate-900" : "text-slate-600 hover:bg-slate-200/50 hover:text-slate-900",
                )}
              >
                <ColorDot color={p.color} />
                <span className="flex-1 truncate">{p.name}</span>
                {p.memberCount > 1 && <Users size={13} className="text-slate-400" aria-label="공유 프로젝트" />}
              </Link>
              {p.role === "OWNER" && (
                <button
                  onClick={() => remove(p)}
                  className="absolute right-1.5 top-1/2 -translate-y-1/2 rounded-md p-1.5 text-slate-400 transition hover:bg-red-50 hover:text-red-600 active:scale-90 md:hidden md:group-hover:block"
                  aria-label={`${p.name} 삭제`}
                >
                  <Trash2 size={14} />
                </button>
              )}
            </li>
          ))}
        </ul>
        </div>
      </aside>
      <ProjectFormModal open={creating} onClose={() => setCreating(false)} />
    </>
  );
}
