"use client";

import clsx from "clsx";
import Link from "next/link";
import { Plus } from "lucide-react";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { moveEvent } from "@/server/actions/events";
import { Button, ColorDot } from "@/components/ui";
import { handleResult } from "@/components/toast";
import { STATUS_META } from "@/lib/constants";
import { addDays, displayEnd, formatRange, startOfAppDay } from "@/lib/dates";
import { TZ_OFFSET_MIN } from "@/lib/recurrence";
import { EventDialog, type EventDialogState } from "@/components/event/event-dialog";
import type { EventDTO, ProjectOption } from "@/components/event/types";

type Item = EventDTO & { assignee: { name: string } | null };

const DAY = 86_400_000;
const OFF = TZ_OFFSET_MIN * 60_000;
const ZOOMS = { day: { label: "일", width: 44 }, week: { label: "주", width: 22 }, month: { label: "월", width: 9 } } as const;
type Zoom = keyof typeof ZOOMS;
const WEEKDAYS = ["일", "월", "화", "수", "목", "금", "토"];
const LABEL_W = "w-32 sm:w-56";

/** 앱 시간대 기준 날짜 정보 */
const local = (t: number) => {
  const d = new Date(t + OFF);
  return { y: d.getUTCFullYear(), m: d.getUTCMonth(), date: d.getUTCDate(), wd: d.getUTCDay() };
};

type Drag = {
  id: string;
  mode: "move" | "start" | "end";
  x0: number;
  start: number;
  end: number;
  delta: number;
  moved: boolean;
};
type Create = { from: number; to: number };

/** 프로젝트 간트차트: 막대를 끌어 기간 이동, 양 끝을 끌어 시작/종료 조정, 빈 줄을 끌어 새 일정 */
export function Gantt({ events, projects, projectId, canEdit }: { events: Item[]; projects: ProjectOption[]; projectId: string; canEdit: boolean }) {
  const [zoom, setZoom] = useState<Zoom>("week");
  const [dialog, setDialog] = useState<EventDialogState | null>(null);
  const [drag, setDrag] = useState<Drag | null>(null);
  const [create, setCreate] = useState<Create | null>(null);
  // 저장 응답이 오기 전까지 옮긴 위치를 유지한다 (서버 데이터가 새로 오면 비운다)
  const [pending, setPending] = useState<Record<string, { start: number; end: number }>>({});
  const scroller = useRef<HTMLDivElement>(null);
  const dw = ZOOMS[zoom].width;

  useEffect(() => setPending({}), [events]);

  const rows = useMemo(
    () =>
      events
        .filter((e) => !e.rrule)
        .map((e) => {
          const p = pending[e.id];
          return { ...e, s: p?.start ?? new Date(e.start).getTime(), en: p?.end ?? new Date(e.end).getTime() };
        })
        .sort((a, b) => a.s - b.s || a.en - b.en),
    [events, pending],
  );
  const recurringCount = events.length - events.filter((e) => !e.rrule).length;

  // 보여 줄 기간: 일정 전체와 오늘 주변을 넉넉히 덮는다
  const today = startOfAppDay().getTime();
  const { origin, days } = useMemo(() => {
    let min = today - 14 * DAY;
    let max = today + 60 * DAY;
    for (const r of rows) {
      min = Math.min(min, r.s);
      max = Math.max(max, r.en);
    }
    const o = startOfAppDay(addDays(new Date(min), -7)).getTime();
    const last = startOfAppDay(addDays(new Date(max), 21)).getTime();
    return { origin: o, days: Math.round((last - o) / DAY) + 1 };
    // 끄는 동안 범위가 출렁이지 않도록 드래그 중엔 다시 계산하지 않는다
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [events, today]);

  const idx = (t: number) => Math.round((startOfAppDay(new Date(t)).getTime() - origin) / DAY);
  const endIdx = (r: { en: number; allDay: boolean }) => idx(displayEnd({ end: new Date(r.en), allDay: r.allDay }).getTime());

  const scrollToToday = () => {
    const el = scroller.current;
    if (el) el.scrollLeft = Math.max(0, idx(today) * dw - el.clientWidth / 3);
  };
  // 처음 열 때와 확대 단계를 바꿀 때 오늘이 보이게
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useLayoutEffect(scrollToToday, [zoom]);

  const headers = useMemo(() => {
    const months: { label: string; from: number; span: number }[] = [];
    const cells = Array.from({ length: days }, (_, i) => {
      const t = origin + i * DAY;
      const l = local(t);
      const last = months[months.length - 1];
      if (!last || l.date === 1) months.push({ label: `${l.y}년 ${l.m + 1}월`, from: i, span: 1 });
      else last.span++;
      return { i, t, ...l };
    });
    return { months, cells };
  }, [origin, days]);

  /** 막대 위치 계산 (드래그 미리보기 포함) */
  function barRange(r: (typeof rows)[number]) {
    let s = idx(r.s);
    let e = endIdx(r);
    if (drag?.id === r.id) {
      if (drag.mode !== "end") s += drag.delta;
      if (drag.mode !== "start") e += drag.delta;
      if (s > e) {
        if (drag.mode === "start") s = e;
        else e = s;
      }
    }
    return { s, e };
  }

  function onBarDown(ev: React.PointerEvent, r: (typeof rows)[number], mode: Drag["mode"]) {
    if (ev.button !== 0) return;
    ev.stopPropagation();
    if (!canEdit) return;
    (ev.currentTarget as HTMLElement).setPointerCapture(ev.pointerId);
    setDrag({ id: r.id, mode, x0: ev.clientX, start: r.s, end: r.en, delta: 0, moved: false });
  }
  function onBarMove(ev: React.PointerEvent) {
    if (!drag) return;
    const dx = ev.clientX - drag.x0;
    const delta = Math.round(dx / dw);
    const moved = drag.moved || Math.abs(dx) > 4;
    if (delta !== drag.delta || moved !== drag.moved) setDrag({ ...drag, delta, moved });
  }
  async function onBarUp(r: (typeof rows)[number]) {
    const d = drag;
    setDrag(null);
    if (!canEdit || !d) return openEvent(r);
    if (!d.moved) return openEvent(r);
    if (d.delta === 0) return;
    const { s, e } = barRange(r);
    let start = d.start;
    let end = d.end;
    if (d.mode !== "end") start = d.start + (s - idx(d.start)) * DAY;
    if (d.mode !== "start") end = d.end + (e - endIdx({ en: d.end, allDay: r.allDay })) * DAY;
    if (end < start) end = start;
    setPending((p) => ({ ...p, [r.id]: { start, end } }));
    const ok = handleResult(await moveEvent(r.id, new Date(start).toISOString(), new Date(end).toISOString()), "기간을 변경했습니다.");
    if (!ok)
      setPending((p) => {
        const rest = { ...p };
        delete rest[r.id];
        return rest;
      });
  }
  function openEvent(r: Item) {
    setDialog({ mode: "edit", event: r, readOnly: !canEdit });
  }

  function dayAt(ev: React.PointerEvent) {
    const rect = (ev.currentTarget as HTMLElement).getBoundingClientRect();
    return Math.max(0, Math.min(days - 1, Math.floor((ev.clientX - rect.left) / dw)));
  }
  function openCreate(from: number, to: number) {
    const a = Math.min(from, to);
    const b = Math.max(from, to);
    setDialog({
      mode: "create",
      defaults: {
        projectId,
        allDay: true,
        start: new Date(origin + a * DAY).toISOString(),
        end: new Date(origin + (b + 1) * DAY).toISOString(),
      },
    });
  }

  const todayIdx = idx(today);
  const width = days * dw;

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <div role="group" aria-label="간트 확대 단계" className="inline-flex overflow-hidden rounded-lg border border-slate-200 bg-white text-xs">
          {(Object.keys(ZOOMS) as Zoom[]).map((z) => (
            <button
              key={z}
              type="button"
              aria-pressed={zoom === z}
              onClick={() => setZoom(z)}
              className={clsx("px-3 py-1.5", zoom === z ? "bg-brand-50 font-medium text-brand-700" : "text-slate-600 hover:bg-slate-50")}
            >
              {ZOOMS[z].label}
            </button>
          ))}
        </div>
        <Button size="sm" variant="secondary" onClick={scrollToToday}>오늘</Button>
        <div className="ml-auto flex items-center gap-3">
          <span className="hidden text-xs text-slate-400 md:inline">
            {canEdit ? "막대를 끌어 기간을 옮기고, 양 끝을 끌어 늘이거나 줄이세요." : "보기 전용입니다."}
          </span>
          {canEdit && (
            <Button size="sm" onClick={() => setDialog({ mode: "create", defaults: { projectId } })}>
              <Plus size={14} /> 일정
            </Button>
          )}
        </div>
      </div>

      <div className="-mx-4 overflow-hidden border-y border-slate-200 bg-white sm:mx-0 sm:rounded-xl sm:border">
        <div ref={scroller} className="overflow-x-auto" aria-label="간트차트">
          <div className="relative" style={{ width: "max-content" }}>
            {/* 머리글: 월 / 일 */}
            <div className="sticky top-0 z-30 flex border-b border-slate-200 bg-white">
              <div className={clsx(LABEL_W, "sticky left-0 z-30 flex shrink-0 items-end border-r border-slate-200 bg-white px-3 pb-1.5 text-xs font-medium text-slate-500")}>
                일정
              </div>
              <div style={{ width }}>
                <div className="relative h-6 border-b border-slate-100">
                  {headers.months.map((m) => (
                    <div
                      key={m.from}
                      className="absolute top-0 h-full border-l border-slate-200 text-xs leading-6 font-medium text-slate-600"
                      style={{ left: m.from * dw, width: m.span * dw }}
                    >
                      {/* 스크롤해도 왼쪽 열 옆에 붙어 있어 지금 보는 달을 알 수 있다 */}
                      <span className="sticky left-32 block w-max px-1.5 sm:left-56">{m.label}</span>
                    </div>
                  ))}
                </div>
                <div className="relative h-7">
                  {headers.cells.map((c) => {
                    const show = zoom !== "month" || c.wd === 1;
                    if (!show) return null;
                    return (
                      <div
                        key={c.i}
                        className={clsx(
                          "absolute top-0 h-full text-center text-[11px] leading-7",
                          c.i === todayIdx ? "font-semibold text-brand-700" : c.wd === 0 ? "text-red-400" : c.wd === 6 ? "text-blue-400" : "text-slate-500",
                        )}
                        style={{ left: c.i * dw, width: zoom === "month" ? dw * 7 : dw, textAlign: zoom === "month" ? "left" : "center" }}
                      >
                        {zoom === "day" ? `${c.date} ${WEEKDAYS[c.wd]}` : c.date}
                      </div>
                    );
                  })}
                </div>
              </div>
            </div>

            <div className="relative">
              {/* 배경: 주말 음영, 주 구분선, 오늘 선 */}
              <div className="pointer-events-none absolute inset-0 flex">
                <div className={clsx(LABEL_W, "shrink-0")} />
                <div className="relative" style={{ width }}>
                  {headers.cells.map((c) =>
                    c.wd === 0 || c.wd === 6 ? (
                      zoom === "month" ? null : <div key={c.i} className="absolute inset-y-0 bg-slate-50" style={{ left: c.i * dw, width: dw }} />
                    ) : c.wd === 1 ? (
                      <div key={c.i} className="absolute inset-y-0 border-l border-slate-100" style={{ left: c.i * dw }} />
                    ) : null,
                  )}
                  <div className="absolute inset-y-0 z-10 w-0.5 bg-brand-500/70" style={{ left: todayIdx * dw + dw / 2 }} />
                </div>
              </div>

              {rows.map((r) => {
                const { s, e } = barRange(r);
                const color = STATUS_META[r.status].color;
                const done = r.status === "DONE";
                const overdue = !done && displayEnd({ end: new Date(r.en), allDay: r.allDay }).getTime() < Date.now();
                return (
                  <div key={r.id} className="relative flex h-11 border-b border-slate-100">
                    <button
                      type="button"
                      onClick={() => openEvent(r)}
                      className={clsx(LABEL_W, "sticky left-0 z-20 flex shrink-0 flex-col justify-center border-r border-slate-200 bg-white px-3 text-left hover:bg-slate-50")}
                    >
                      <span className={clsx("flex items-center gap-1.5 truncate text-sm font-medium", done && "text-slate-400 line-through")}>
                        <ColorDot color={color} />
                        <span className="truncate">{r.title}</span>
                      </span>
                      <span className={clsx("truncate text-[11px]", overdue ? "text-red-500" : "text-slate-400")}>
                        {STATUS_META[r.status].label}
                        {r.assignee && ` · @${r.assignee.name}`}
                      </span>
                    </button>
                    <div className="relative" style={{ width }}>
                      <div
                        role="button"
                        tabIndex={0}
                        aria-label={`${r.title} ${formatRange({ start: new Date(r.s), end: new Date(r.en), allDay: r.allDay })}`}
                        title={`${r.title}\n${formatRange({ start: new Date(r.s), end: new Date(r.en), allDay: r.allDay })}`}
                        onPointerDown={(ev) => onBarDown(ev, r, "move")}
                        onPointerMove={onBarMove}
                        onPointerUp={() => onBarUp(r)}
                        onPointerCancel={() => setDrag(null)}
                        onKeyDown={(ev) => (ev.key === "Enter" || ev.key === " ") && openEvent(r)}
                        className={clsx(
                          "group absolute top-2 flex h-7 items-center overflow-hidden rounded-md text-xs font-medium text-white shadow-sm select-none",
                          canEdit ? "cursor-grab touch-pan-y active:cursor-grabbing" : "cursor-pointer",
                          done && "opacity-60",
                          drag?.id === r.id && "ring-2 ring-brand-300",
                        )}
                        style={{ left: s * dw + 1, width: Math.max(dw - 2, (e - s + 1) * dw - 2), background: color }}
                      >
                        {canEdit && (
                          <span
                            aria-hidden
                            onPointerDown={(ev) => onBarDown(ev, r, "start")}
                            className="absolute inset-y-0 left-0 w-2 cursor-ew-resize bg-black/0 group-hover:bg-black/15"
                          />
                        )}
                        <span className={clsx("truncate px-2", done && "line-through")}>{r.title}</span>
                        {canEdit && (
                          <span
                            aria-hidden
                            onPointerDown={(ev) => onBarDown(ev, r, "end")}
                            className="absolute inset-y-0 right-0 w-2 cursor-ew-resize bg-black/0 group-hover:bg-black/15"
                          />
                        )}
                      </div>
                    </div>
                  </div>
                );
              })}

              {canEdit ? (
                <div className="relative flex h-11">
                  <div className={clsx(LABEL_W, "sticky left-0 z-20 flex shrink-0 items-center border-r border-slate-200 bg-white px-3 text-xs text-slate-400")}>
                    + 새 일정
                  </div>
                  <div
                    className="relative cursor-crosshair touch-pan-y"
                    style={{ width }}
                    aria-label="끌어서 새 일정 기간 선택"
                    onPointerDown={(ev) => {
                      if (ev.button !== 0) return;
                      (ev.currentTarget as HTMLElement).setPointerCapture(ev.pointerId);
                      const d = dayAt(ev);
                      setCreate({ from: d, to: d });
                    }}
                    onPointerMove={(ev) => create && setCreate({ ...create, to: dayAt(ev) })}
                    onPointerUp={() => {
                      if (create) openCreate(create.from, create.to);
                      setCreate(null);
                    }}
                    onPointerCancel={() => setCreate(null)}
                  >
                    {create && (
                      <div
                        className="absolute top-2 h-7 rounded-md border-2 border-dashed border-brand-400 bg-brand-50/70"
                        style={{ left: Math.min(create.from, create.to) * dw, width: (Math.abs(create.to - create.from) + 1) * dw }}
                      />
                    )}
                  </div>
                </div>
              ) : (
                rows.length === 0 && (
                  <div className="flex h-11">
                    <div className={clsx(LABEL_W, "sticky left-0 shrink-0 px-3 text-xs leading-11 text-slate-400")}>일정이 없습니다.</div>
                  </div>
                )
              )}
            </div>
          </div>
        </div>
      </div>

      {recurringCount > 0 && (
        <p className="text-xs text-slate-400">
          반복 일정 {recurringCount}건은 간트차트에 표시하지 않습니다.{" "}
          <Link href="/calendar" className="text-brand-600 hover:underline">달력에서 보기</Link>
        </p>
      )}

      <EventDialog state={dialog} onClose={() => setDialog(null)} projects={projects} />
    </div>
  );
}
