"use client";

import FullCalendar from "@fullcalendar/react";
import dayGridPlugin from "@fullcalendar/daygrid";
import timeGridPlugin from "@fullcalendar/timegrid";
import interactionPlugin from "@fullcalendar/interaction";
import listPlugin from "@fullcalendar/list";
import type { EventInput, EventSourceFuncArg } from "@fullcalendar/core";
import clsx from "clsx";
import { ChevronDown, Plus, SlidersHorizontal } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { fetchCalendarEvents, type CalendarItem } from "@/server/actions/reads";
import { moveEvent } from "@/server/actions/events";
import { Button, ColorDot } from "@/components/ui";
import { handleResult } from "@/components/toast";
import { STATUS_META, STATUS_ORDER, type Status } from "@/lib/constants";
import { EVENTS_CHANGED, EventDialog, type EventDialogState } from "@/components/event/event-dialog";
import type { ProjectOption } from "@/components/event/types";

type Filters = { projectIds: string[]; statuses: Status[]; personal: boolean; routines: boolean; colorBy: "status" | "project" };
const DEFAULT: Filters = { projectIds: [], statuses: [], personal: true, routines: true, colorBy: "status" };
const STORAGE = "allo:calendar-filters";

export function CalendarView({
  projects,
  fixedProjectId,
  canCreate = true,
}: {
  projects: ProjectOption[];
  /** 프로젝트 상세에서 사용 시 해당 프로젝트로 고정 */
  fixedProjectId?: string;
  canCreate?: boolean;
}) {
  const ref = useRef<FullCalendar>(null);
  const [filters, setFilters] = useState<Filters>(DEFAULT);
  const [dialog, setDialog] = useState<EventDialogState | null>(null);
  const [isMobile, setIsMobile] = useState(false);
  const [filtersOpen, setFiltersOpen] = useState(false);

  // 작은 화면 여부 (640px 미만)
  useEffect(() => {
    const mq = window.matchMedia("(max-width: 639px)");
    const on = () => setIsMobile(mq.matches);
    on();
    mq.addEventListener("change", on);
    return () => mq.removeEventListener("change", on);
  }, []);

  useEffect(() => {
    if (fixedProjectId) return;
    try {
      const saved = localStorage.getItem(STORAGE);
      if (saved) setFilters({ ...DEFAULT, ...JSON.parse(saved) });
    } catch {}
  }, [fixedProjectId]);

  const update = (patch: Partial<Filters>) =>
    setFilters((f) => {
      const next = { ...f, ...patch };
      if (!fixedProjectId) localStorage.setItem(STORAGE, JSON.stringify(next));
      return next;
    });

  const refetch = useCallback(() => ref.current?.getApi().refetchEvents(), []);
  useEffect(refetch, [filters, refetch]);
  // 상단 '일정 등록'처럼 이 화면 밖에서 일정을 만들면 다시 불러온다
  useEffect(() => {
    window.addEventListener(EVENTS_CHANGED, refetch);
    return () => window.removeEventListener(EVENTS_CHANGED, refetch);
  }, [refetch]);

  const source = useMemo(
    () => async (arg: EventSourceFuncArg): Promise<EventInput[]> => {
      const items = await fetchCalendarEvents({
        start: arg.start.toISOString(),
        end: arg.end.toISOString(),
        projectIds: fixedProjectId ? [fixedProjectId] : filters.projectIds,
        statuses: filters.statuses,
        personal: filters.personal,
        routines: filters.routines,
      });
      return items.map((it) => {
        const color =
          filters.colorBy === "project" ? (it.project?.color ?? "#64748b") : STATUS_META[it.event.status].color;
        return {
          id: it.key,
          title: `${it.isRecurring ? "↻ " : ""}${it.event.title}`,
          start: it.occurrenceStart,
          end: it.occurrenceEnd,
          allDay: it.event.allDay,
          backgroundColor: color,
          borderColor: color,
          editable: it.canEdit && !it.isRecurring,
          classNames: it.event.status === "DONE" ? ["opacity-60", "line-through"] : [],
          extendedProps: it,
        };
      });
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [JSON.stringify(filters), fixedProjectId],
  );

  const toggle = <T,>(list: T[], v: T) => (list.includes(v) ? list.filter((x) => x !== v) : [...list, v]);

  return (
    <div className="space-y-3">
      <div className="flex items-center gap-2 sm:hidden">
        <button
          type="button"
          onClick={() => setFiltersOpen((o) => !o)}
          aria-expanded={filtersOpen}
          className="inline-flex h-10 items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 text-sm text-slate-700"
        >
          <SlidersHorizontal size={15} /> 필터
          {filters.statuses.length + filters.projectIds.length > 0 && (
            <span className="rounded-full bg-brand-600 px-1.5 text-[11px] font-semibold text-white">
              {filters.statuses.length + filters.projectIds.length}
            </span>
          )}
          <ChevronDown size={14} className={clsx("transition", filtersOpen && "rotate-180")} />
        </button>
        {canCreate && (
          <Button className="ml-auto" onClick={() => setDialog({ mode: "create", defaults: { projectId: fixedProjectId ?? null } })}>
            <Plus size={15} /> 일정
          </Button>
        )}
      </div>
      <div
        className={clsx(
          "flex-wrap items-center gap-x-4 gap-y-3 rounded-xl border border-slate-200 bg-white p-3 text-sm sm:flex sm:gap-y-2",
          filtersOpen ? "flex" : "hidden",
        )}
      >
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="mr-1 text-xs font-medium text-slate-500">상태</span>
          {STATUS_ORDER.map((s) => (
            <Chip key={s} active={filters.statuses.includes(s)} onClick={() => update({ statuses: toggle(filters.statuses, s) })}>
              <ColorDot color={STATUS_META[s].color} /> {STATUS_META[s].label}
            </Chip>
          ))}
        </div>
        {!fixedProjectId && (
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="mr-1 text-xs font-medium text-slate-500">프로젝트</span>
            {projects.map((p) => (
              <Chip key={p.id} active={filters.projectIds.includes(p.id)} onClick={() => update({ projectIds: toggle(filters.projectIds, p.id) })}>
                <ColorDot color={p.color} /> {p.name}
              </Chip>
            ))}
            {projects.length === 0 && <span className="text-xs text-slate-400">없음</span>}
          </div>
        )}
        <div className="flex flex-wrap items-center gap-3 text-xs text-slate-600">
          {!fixedProjectId && (
            <label className={clsx("flex items-center gap-1", filters.projectIds.length && "opacity-40")} title="프로젝트를 고르면 개인 일정은 숨겨집니다">
              <input type="checkbox" className="accent-brand-600" checked={filters.personal} onChange={(e) => update({ personal: e.target.checked })} />
              개인 일정
            </label>
          )}
          <label className="flex items-center gap-1">
            <input type="checkbox" className="accent-brand-600" checked={filters.routines} onChange={(e) => update({ routines: e.target.checked })} />
            반복 일정
          </label>
          <select
            value={filters.colorBy}
            onChange={(e) => update({ colorBy: e.target.value as Filters["colorBy"] })}
            className="rounded border border-slate-200 px-1.5 py-0.5"
            aria-label="색상 기준"
          >
            <option value="status">상태별 색</option>
            <option value="project">프로젝트별 색</option>
          </select>
          {(filters.statuses.length > 0 || filters.projectIds.length > 0) && (
            <button className="text-brand-600 hover:underline" onClick={() => update({ statuses: [], projectIds: [] })}>
              필터 초기화
            </button>
          )}
        </div>
        {canCreate && (
          <Button size="sm" className="ml-auto max-sm:hidden" onClick={() => setDialog({ mode: "create", defaults: { projectId: fixedProjectId ?? null } })}>
            <Plus size={14} /> 일정
          </Button>
        )}
      </div>

      <div className="-mx-4 border-y border-slate-200 bg-white p-2 sm:mx-0 sm:rounded-xl sm:border sm:p-3">
        <FullCalendar
          ref={ref}
          plugins={[dayGridPlugin, timeGridPlugin, listPlugin, interactionPlugin]}
          initialView="dayGridMonth"
          locale="ko"
          headerToolbar={
            isMobile
              ? { left: "title", right: "prev,today,next" }
              : { left: "prev,next today", center: "title", right: "dayGridMonth,timeGridWeek,timeGridDay,listWeek" }
          }
          footerToolbar={isMobile ? { center: "dayGridMonth,timeGridDay,listWeek" } : undefined}
          buttonText={{ today: "오늘", month: "월", week: "주", day: "일", list: "목록" }}
          noEventsText="일정이 없습니다."
          height="auto"
          dayMaxEvents={isMobile ? 2 : 4}
          moreLinkText={(n) => `+${n}`}
          displayEventTime={!isMobile}
          longPressDelay={300}
          nowIndicator
          selectable={canCreate}
          events={source}
          eventTimeFormat={{ hour: "2-digit", minute: "2-digit", hour12: false }}
          select={(info) =>
            setDialog({
              mode: "create",
              defaults: { start: info.start.toISOString(), end: info.end.toISOString(), allDay: info.allDay, projectId: fixedProjectId ?? null },
            })
          }
          eventClick={(info) => {
            const it = info.event.extendedProps as CalendarItem;
            setDialog({ mode: "edit", event: it.event, occurrenceStart: it.isRecurring ? it.occurrenceStart : undefined, readOnly: !it.canEdit });
          }}
          eventDrop={async (info) => {
            const it = info.event.extendedProps as CalendarItem;
            const ok = handleResult(await moveEvent(it.event.id, info.event.start!.toISOString(), (info.event.end ?? info.event.start)!.toISOString()));
            if (!ok) info.revert();
            else refetch();
          }}
          eventResize={async (info) => {
            const it = info.event.extendedProps as CalendarItem;
            const ok = handleResult(await moveEvent(it.event.id, info.event.start!.toISOString(), info.event.end!.toISOString()));
            if (!ok) info.revert();
            else refetch();
          }}
        />
      </div>
      <EventDialog
        state={dialog}
        projects={projects}
        onClose={() => {
          setDialog(null);
          refetch();
        }}
      />
    </div>
  );
}

function Chip({ active, onClick, children }: { active: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={active}
      className={clsx(
        "inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs",
        active ? "border-brand-500 bg-brand-50 text-brand-700" : "border-slate-200 text-slate-600 hover:bg-slate-50",
      )}
    >
      {children}
    </button>
  );
}
