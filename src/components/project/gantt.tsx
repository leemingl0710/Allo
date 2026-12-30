"use client";

import clsx from "clsx";
import Link from "next/link";
import { Plus } from "lucide-react";
import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { moveEvent } from "@/server/actions/events";
import { Button, ColorDot } from "@/components/ui";
import { handleResult, toast } from "@/components/toast";
import { useStableCallback } from "@/components/use-stable-callback";
import { STATUS_META } from "@/lib/constants";
import { addDays, displayEnd, formatRange, startOfAppDay } from "@/lib/dates";
import { TZ_OFFSET_MIN } from "@/lib/timezone";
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
/** 간트 한 줄. s · en은 지금 화면에 보이는 시작 · 끝 (저장 중인 막대는 옮긴 자리) */
type Row = { event: Item; s: number; en: number };
type Create = { from: number; to: number };

/** 프로젝트 간트차트: 막대를 끌어 기간 이동, 양 끝을 끌어 시작/종료 조정, 빈 줄을 끌어 새 일정 */
export function Gantt({
  events,
  recurringCount,
  projects,
  projectId,
  canEdit,
}: {
  /** 반복하지 않는 일정 */
  events: Item[];
  /** 간트에 표시하지 않는 반복 일정 수 */
  recurringCount: number;
  projects: ProjectOption[];
  projectId: string;
  canEdit: boolean;
}) {
  const [zoom, setZoom] = useState<Zoom>("week");
  const [dialog, setDialog] = useState<EventDialogState | null>(null);
  const [drag, setDrag] = useState<Drag | null>(null);
  const [create, setCreate] = useState<Create | null>(null);
  // 저장 응답이 오기 전까지 옮긴 위치를 유지한다. savedAt: 저장 성공 응답을 받은 시각
  const [pending, setPending] = useState<Record<string, { start: number; end: number; savedAt?: number }>>({});
  const scroller = useRef<HTMLDivElement>(null);
  const dw = ZOOMS[zoom].width;

  // 서버 데이터가 새로 오면, 그 데이터에 반영됐거나 저장이 끝난 막대만 비운다. 아직 저장 중인 다른 막대는 옮긴 자리에 둔다.
  useEffect(() => {
    setPending((p) => {
        const next = { ...p };
        for (const [id, v] of Object.entries(p)) {
          const ev = events.find((e) => e.id === id);
          const synced = !!ev && new Date(ev.start).getTime() === v.start && new Date(ev.end).getTime() === v.end;
          // 저장된 값도 서버 데이터에 반영돼야 비운다. 다른 작업의 오래된 데이터가 먼저 와도 튀지 않게. (끝내 같아지지 않으면 onBarUp의 타이머가 비운다)
          if (!ev || synced) delete next[id];
        }
        return Object.keys(next).length === Object.keys(p).length ? p : next;
      });
  }, [events]);

  const rows = useMemo(
    () =>
      events
        .map((e) => {
          const p = pending[e.id];
          return { event: e, s: p?.start ?? new Date(e.start).getTime(), en: p?.end ?? new Date(e.end).getTime() };
        })
        .sort((a, b) => a.s - b.s || a.en - b.en),
    [events, pending],
  );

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
  const endIdx = (en: number, allDay: boolean) => idx(displayEnd({ end: new Date(en), allDay }).getTime());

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
  function barRange(r: Row) {
    let s = idx(r.s);
    let e = endIdx(r.en, r.event.allDay);
    if (drag?.id === r.event.id) {
      if (drag.mode !== "end") s += drag.delta;
      if (drag.mode !== "start") e += drag.delta;
      if (s > e) {
        if (drag.mode === "start") s = e;
        else e = s;
      }
    }
    return { s, e };
  }

  function onBarDown(ev: React.PointerEvent, r: Row, mode: Drag["mode"]) {
    if (ev.button !== 0) return;
    ev.stopPropagation();
    if (!canEdit) return;
    (ev.currentTarget as HTMLElement).setPointerCapture(ev.pointerId);
    setDrag({ id: r.event.id, mode, x0: ev.clientX, start: r.s, end: r.en, delta: 0, moved: false });
  }
  function onBarMove(ev: React.PointerEvent) {
    if (!drag) return;
    const dx = ev.clientX - drag.x0;
    const delta = Math.round(dx / dw);
    const moved = drag.moved || Math.abs(dx) > 4;
    if (delta !== drag.delta || moved !== drag.moved) setDrag({ ...drag, delta, moved });
  }
  async function onBarUp(ev: React.PointerEvent, r: Row) {
    const d = drag;
    const { id, allDay } = r.event;
    setDrag(null);
    // 왼쪽 버튼(터치·펜 포함)으로 누른 경우만 처리한다. 우클릭·휠 클릭은 브라우저 메뉴에 맡긴다.
    if (ev.button !== 0) return;
    if (!canEdit || !d) return openEvent(r);
    if (!d.moved) return openEvent(r);
    if (d.delta === 0) return;
    const { s, e } = barRange(r);
    let start = d.start;
    let end = d.end;
    if (d.mode !== "end") start = d.start + (s - idx(d.start)) * DAY;
    if (d.mode !== "start") end = d.end + (e - endIdx(d.end, allDay)) * DAY;
    // 미리보기는 한쪽 끝을 반대쪽 칸에서 멈춘다. 저장도 미리보기 칸을 기준으로: 시작은 그 칸의 0시,
    // 끝은 그 칸의 끝(종일은 다음 날 0시, 시간 일정은 그날 23:59)으로 맞춘다.
    if (d.end > d.start) {
      // 시간 일정이 정확히 0시에 끝나면 그 칸의 0시가 곧 끝이므로, 끝나기 1분 전으로 맞춘다
      if (d.mode === "start" && start >= end) start = Math.min(origin + s * DAY, end - 60_000);
      if (d.mode === "end" && end <= start) end = origin + (e + 1) * DAY - (allDay ? 0 : 60_000);
    }
    // 그래도 길이가 줄어 없어지면 이동을 취소한다. 원래 길이가 0인 일정은 그대로 옮길 수 있다.
    if (end < start || (end === start && d.end > d.start)) {
      toast("시작이 끝보다 늦거나 같을 수 없습니다.", "error");
      return;
    }
    setPending((p) => ({ ...p, [id]: { start, end } }));
    let ok = false;
    try {
      ok = handleResult(await moveEvent(id, new Date(start).toISOString(), new Date(end).toISOString()), "기간을 변경했습니다.");
    } catch {
      toast("기간을 바꾸지 못했습니다. 다시 시도해 주세요.", "error");
    }
    const savedAt = Date.now();
    // 같은 막대를 그사이 다시 옮겼으면 그 값은 건드리지 않는다
    const isThis = (cur?: { start: number; end: number; savedAt?: number }) => !!cur && cur.start === start && cur.end === end;
    setPending((p) => {
      if (!isThis(p[id])) return p;
      const rest = { ...p };
      // 실패하면 바로 원래 자리로 돌린다. 성공하면 서버 데이터에 반영될 때 비운다.
      if (ok) rest[id] = { ...p[id], savedAt };
      else delete rest[id];
      return rest;
    });
    // 서버 데이터가 끝내 같아지지 않거나(동시에 다른 사람이 고침, 서버가 값을 다듬음) 새 데이터가 오지 않아도 5초 뒤엔 서버 값을 따른다
    if (ok)
      setTimeout(
        () =>
          setPending((p) => {
            if (!isThis(p[id]) || p[id].savedAt !== savedAt) return p;
            const rest = { ...p };
            delete rest[id];
            return rest;
          }),
        5000,
      );
  }
  /** 저장이 끝난 옮긴 기간은 화면에 보이는 대로 연다. 아직 저장 중이면 실패할 수 있으니 열지 않는다. */
  function openEvent(r: Row) {
    const p = pending[r.event.id];
    if (p && p.savedAt === undefined) {
      toast("기간을 저장하는 중입니다. 잠시 후 다시 열어 주세요.", "error");
      return;
    }
    setDialog({ mode: "edit", event: { ...r.event, start: new Date(r.s).toISOString(), end: new Date(r.en).toISOString() }, readOnly: !canEdit });
  }

  // 줄(GanttRow)은 memo라 다시 그려도 같은 함수를 넘겨야 끌고 있는 막대만 다시 그린다
  const open = useStableCallback(openEvent);
  const barDown = useStableCallback(onBarDown);
  const barMove = useStableCallback(onBarMove);
  const barUp = useStableCallback(onBarUp);
  const cancelDrag = useCallback(() => setDrag(null), []);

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
        <div role="group" aria-label="간트 확대 단계" className="inline-flex gap-0.5 rounded-lg bg-slate-100 p-0.5 text-label font-medium">
          {(Object.keys(ZOOMS) as Zoom[]).map((z) => (
            <button
              key={z}
              type="button"
              aria-pressed={zoom === z}
              onClick={() => setZoom(z)}
              className={clsx("h-7 rounded-md px-3 transition active:scale-95", zoom === z ? "bg-white text-slate-900 shadow-control" : "text-slate-500 hover:text-slate-800")}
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

      <div className="-mx-4 animate-fade-in overflow-hidden border-y border-slate-200 bg-white sm:mx-0 sm:rounded-xl sm:border sm:shadow-card">
        <div ref={scroller} className="overflow-x-auto" aria-label="간트차트">
          <div className="relative" style={{ width: "max-content" }}>
            <GanttHeader headers={headers} zoom={zoom} width={width} todayIdx={todayIdx} />

            <div className="relative">
              <GanttGrid headers={headers} zoom={zoom} width={width} todayIdx={todayIdx} />

              {rows.map((r) => {
                const { s, e } = barRange(r);
                return (
                  <GanttRow
                    key={r.event.id}
                    event={r.event}
                    start={r.s}
                    end={r.en}
                    left={s * dw + 1}
                    barWidth={Math.max(dw - 2, (e - s + 1) * dw - 2)}
                    width={width}
                    canEdit={canEdit}
                    dragging={drag?.id === r.event.id}
                    onOpen={open}
                    onBarDown={barDown}
                    onBarMove={barMove}
                    onBarUp={barUp}
                    onBarCancel={cancelDrag}
                  />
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
          <Link href={`/calendar?project=${encodeURIComponent(projectId)}`} prefetch={false} className="text-brand-600 hover:underline">달력에서 보기</Link>
        </p>
      )}

      <EventDialog
        state={dialog}
        onClose={() => {
          // 수정 창에서 고쳤을 수 있으니, 저장이 끝난 임시 위치는 비우고 서버 값을 따른다
          const id = dialog?.mode === "edit" ? dialog.event.id : null;
          if (id)
            setPending((p) => {
              if (p[id]?.savedAt === undefined) return p;
              const rest = { ...p };
              delete rest[id];
              return rest;
            });
          setDialog(null);
        }}
        projects={projects}
      />
    </div>
  );
}

type Headers = {
  months: { label: string; from: number; span: number }[];
  cells: ({ i: number; t: number } & ReturnType<typeof local>)[];
};
type ScaleProps = { headers: Headers; zoom: Zoom; width: number; todayIdx: number };

/** 머리글: 월 / 일 */
const GanttHeader = memo(function GanttHeader({ headers, zoom, width, todayIdx }: ScaleProps) {
  const dw = ZOOMS[zoom].width;
  return (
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
                  "absolute top-0 h-full text-center text-xs leading-7 tabular-nums",
                  c.i === todayIdx ? "font-semibold text-brand-600" : c.wd === 0 ? "text-red-400" : c.wd === 6 ? "text-blue-400" : "text-slate-500",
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
  );
});

/** 배경: 주말 음영, 주 구분선, 오늘 선 */
const GanttGrid = memo(function GanttGrid({ headers, zoom, width, todayIdx }: ScaleProps) {
  const dw = ZOOMS[zoom].width;
  return (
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
        <div className="absolute inset-y-0 w-px bg-brand-500" style={{ left: todayIdx * dw + dw / 2 }} />
      </div>
    </div>
  );
});

/** 일정 한 줄. 막대를 끄는 동안 다른 줄은 다시 그리지 않는다. on으로 시작하는 함수는 매번 같은 것을 넘긴다 */
const GanttRow = memo(function GanttRow({
  event,
  start,
  end,
  left,
  barWidth,
  width,
  canEdit,
  dragging,
  onOpen,
  onBarDown,
  onBarMove,
  onBarUp,
  onBarCancel,
}: {
  event: Item;
  start: number;
  end: number;
  left: number;
  barWidth: number;
  /** 달력 쪽 전체 너비 */
  width: number;
  canEdit: boolean;
  dragging: boolean;
  onOpen: (r: Row) => void;
  onBarDown: (ev: React.PointerEvent, r: Row, mode: Drag["mode"]) => void;
  onBarMove: (ev: React.PointerEvent) => void;
  onBarUp: (ev: React.PointerEvent, r: Row) => void;
  onBarCancel: () => void;
}) {
  const r: Row = { event, s: start, en: end };
  const color = STATUS_META[event.status].color;
  const done = event.status === "DONE";
  const overdue = !done && displayEnd({ end: new Date(end), allDay: event.allDay }).getTime() < Date.now();
  const range = formatRange({ start: new Date(start), end: new Date(end), allDay: event.allDay });
  return (
    <div className="relative flex h-11 border-b border-slate-100">
      <button
        type="button"
        onClick={() => onOpen(r)}
        className={clsx(LABEL_W, "sticky left-0 z-20 flex shrink-0 flex-col justify-center border-r border-slate-200 bg-white px-3 text-left transition-colors hover:bg-slate-50 focus-visible:-outline-offset-2")}
      >
        <span className={clsx("flex items-center gap-1.5 truncate text-sm font-medium", done && "text-slate-400 line-through")}>
          <ColorDot color={color} />
          <span className="truncate">{event.title}</span>
        </span>
        <span className={clsx("truncate text-xs", overdue ? "text-red-600" : "text-slate-500")}>
          {STATUS_META[event.status].label}
          {event.assignee && ` · @${event.assignee.name}`}
        </span>
      </button>
      <div className="relative" style={{ width }}>
        <div
          role="button"
          tabIndex={0}
          aria-label={`${event.title} ${range}`}
          title={`${event.title}\n${range}`}
          onPointerDown={(ev) => onBarDown(ev, r, "move")}
          onPointerMove={onBarMove}
          onPointerUp={(ev) => onBarUp(ev, r)}
          onPointerCancel={onBarCancel}
          onKeyDown={(ev) => (ev.key === "Enter" || ev.key === " ") && onOpen(r)}
          className={clsx(
            "group chip-tint absolute top-2 flex h-7 items-center overflow-hidden rounded-md text-xs font-medium transition-[filter] select-none hover:brightness-95",
            canEdit ? "cursor-grab touch-pan-y active:cursor-grabbing" : "cursor-pointer",
            done && "opacity-60",
            dragging && "ring-2 ring-brand-300",
          )}
          style={{ left, width: barWidth, "--chip": color } as React.CSSProperties}
        >
          {canEdit && (
            <span
              aria-hidden
              onPointerDown={(ev) => onBarDown(ev, r, "start")}
              className="absolute inset-y-0 left-0 w-2 cursor-ew-resize bg-black/0 group-hover:bg-black/15"
            />
          )}
          <span className={clsx("truncate pl-2.5 pr-2", done && "line-through")}>{event.title}</span>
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
});
