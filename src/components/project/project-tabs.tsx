"use client";

import clsx from "clsx";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";

/** 프로젝트 화면의 탭. 밑줄이 고른 탭으로 미끄러진다 */
export function ProjectTabs({
  projectId,
  tabs,
  current,
  memberCount,
}: {
  projectId: string;
  tabs: readonly { key: string; label: string }[];
  current: string;
  memberCount: number;
}) {
  const nav = useRef<HTMLElement>(null);
  const [line, setLine] = useState<{ x: number; w: number } | null>(null);

  useEffect(() => {
    const el = nav.current;
    if (!el) return;
    const measure = () => {
      const a = el.querySelector<HTMLElement>("[aria-current=page]");
      if (a) setLine({ x: a.offsetLeft, w: a.offsetWidth });
    };
    measure();
    // 글꼴이 늦게 적용되면 탭 너비가 달라진다
    const ro = new ResizeObserver(measure);
    el.querySelectorAll("a").forEach((a) => ro.observe(a));
    return () => ro.disconnect();
  }, [current, memberCount]);

  return (
    <nav
      ref={nav}
      className="relative -mx-4 flex gap-1 overflow-x-auto px-4 shadow-[inset_0_-1px_0_var(--color-slate-200)] [scrollbar-width:none] sm:mx-0 sm:px-0"
    >
      {tabs.map((t) => (
        <Link
          key={t.key}
          href={`/projects/${projectId}?tab=${t.key}`}
          prefetch={false} // 이유는 사이드바 메뉴와 같다
          aria-current={current === t.key ? "page" : undefined}
          className={clsx(
            "whitespace-nowrap px-3 py-2.5 text-sm font-medium transition-colors focus-visible:-outline-offset-2",
            // 밑줄은 아래 span이 그린다. border-brand-600은 고른 탭 표시로만 남겨 둔다 (E2E가 확인)
            current === t.key ? "border-brand-600 text-slate-900" : "text-slate-500 hover:text-slate-800",
          )}
        >
          {t.label}
          {t.key === "members" && <span className="ml-1.5 text-xs font-normal text-slate-400 tabular-nums">{memberCount}</span>}
        </Link>
      ))}
      {line && (
        <span
          aria-hidden
          className="absolute bottom-0 left-0 h-0.5 w-px origin-left bg-brand-600 transition-transform duration-300"
          style={{ transform: `translateX(${line.x}px) scaleX(${line.w})` }}
        />
      )}
    </nav>
  );
}
