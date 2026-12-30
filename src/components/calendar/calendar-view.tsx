"use client";

import FullCalendar from "@fullcalendar/react";
import dayGridPlugin from "@fullcalendar/daygrid";
import timeGridPlugin from "@fullcalendar/timegrid";
import interactionPlugin, { type EventResizeDoneArg } from "@fullcalendar/interaction";
import listPlugin from "@fullcalendar/list";
import type { EventDropArg, EventInput, EventSourceFuncArg } from "@fullcalendar/core";
import clsx from "clsx";
import { ChevronDown, Plus, SlidersHorizontal } from "lucide-react";
import { unstable_rethrow, useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { CalendarData, CalendarItem, CalendarLeave } from "@/server/calendar";
import { moveEvent } from "@/server/actions/events";
import { getLeaveLedger } from "@/server/actions/leave";
import type { LeaveLedger } from "@/lib/leave-preview";
import { Button, ColorDot, metaText } from "@/components/ui";
import { handleResult, toast } from "@/components/toast";
import { calendarSearchParams, nextDay, statutoryHolidays, type CalendarHoliday } from "@/lib/calendar";
import { STATUS_META, STATUS_ORDER, type Status } from "@/lib/constants";
import { markPagesStale } from "@/lib/stale-pages";
import { EVENTS_CHANGED, EventDialog, type EventDialogState } from "@/components/event/event-dialog";
import type { ProjectOption } from "@/components/event/types";
import { LeaveDetailDialog, LeaveSelectPopover, type LeaveDetail, type LeaveSelection } from "@/components/leave/leave-popover";
import { LEAVE_UNIT_LABEL } from "@/lib/leave";

const SCOPES = { all: "전체", personal: "개인", project: "프로젝트" } as const;
type Scope = keyof typeof SCOPES;
type Filters = { scope: Scope; projectIds: string[]; statuses: Status[]; routines: boolean; holidays: boolean; colorBy: "status" | "project" };
const DEFAULT: Filters = { scope: "all", projectIds: [], statuses: [], routines: true, holidays: true, colorBy: "project" };

/** 공휴일 · 회사 공유일 색 */
const HOLIDAY_COLOR: Record<CalendarHoliday["kind"], string> = { HOLIDAY: "#ef4444", CLOSED: "#f97316", EVENT: "#0d9488" };
/** 날짜 숫자를 빨갛게 칠할 쉬는 날 */
const isDayOff = (h: CalendarHoliday) => h.kind !== "EVENT";
const ymd = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
const STORAGE = "allo:calendar-filters";

async function fetchCalendar(search: string): Promise<CalendarData> {
  const res = await fetch(`/api/calendar?${search}`);
  // 로그인이 풀렸으면 응답이 로그인 화면으로 넘어간다. 화면을 다시 열어, 로그인한 뒤 달력으로 돌아오게 한다
  if (res.redirected) {
    window.location.reload();
    throw new Error("로그인이 필요합니다.");
  }
  if (!res.ok) throw new Error(`달력을 불러오지 못했습니다. (${res.status})`);
  return res.json();
}

function eventInput(it: CalendarItem, colorBy: Filters["colorBy"]): EventInput {
  // 프로젝트 색 기준이어도 개인 일정은 프로젝트 색이 없으니 상태 색으로 보여 준다
  const color = colorBy === "project" && it.project ? it.project.color : STATUS_META[it.event.status].color;
  return {
    id: it.key,
    title: `${it.isRecurring ? "↻ " : ""}${it.project ? `[${it.project.name}] ` : ""}${it.event.title}`,
    start: it.occurrenceStart,
    end: it.occurrenceEnd,
    allDay: it.event.allDay,
    backgroundColor: color,
    borderColor: color,
    editable: it.canEdit && !it.isRecurring,
    classNames: it.event.status === "DONE" ? ["opacity-60", "line-through"] : [],
    extendedProps: it,
  };
}

/** 지금 달력에 떠 있는 일정. 끌어서 옮긴 일정은 옮긴 자리로 */
function shownItems(calendar: FullCalendar | null): CalendarItem[] {
  return (calendar?.getApi().getEvents() ?? []).flatMap((e) => {
    const it = e.extendedProps as CalendarItem;
    if (!it.event || !e.start) return []; // 공휴일 · 회사 공유일 · 연차
    return { ...it, event: { ...it.event, allDay: e.allDay }, occurrenceStart: e.start.toISOString(), occurrenceEnd: (e.end ?? e.start).toISOString() };
  });
}

function holidayInput(h: CalendarHoliday): EventInput {
  return {
    id: h.key,
    title: h.kind === "HOLIDAY" ? h.title : `[회사] ${h.title}`,
    start: h.start,
    end: h.end,
    allDay: true,
    editable: false,
    backgroundColor: HOLIDAY_COLOR[h.kind],
    borderColor: HOLIDAY_COLOR[h.kind],
    classNames: ["allo-holiday"],
    // 같은 날 일정보다 위에 보이게: FullCalendar는 order 값이 없는 일정을 뒤로 보낸다 (0은 '없음'으로 취급되므로 1)
    extendedProps: { holiday: h, order: 1 },
  };
}

function leaveInput(l: CalendarLeave): EventInput {
  return {
    id: `leave:${l.id}`,
    title: LEAVE_UNIT_LABEL[l.unit],
    start: l.startDate,
    end: l.end,
    allDay: true,
    editable: false,
    backgroundColor: "#8fb6e2",
    borderColor: "#1f5aa8",
    textColor: "#194a8c",
    classNames: ["allo-leave"],
    extendedProps: { leave: l, order: 1 },
  };
}

export function CalendarView({
  projects,
  canCreate = true,
  company = false,
  leave = true,
  focusProjectId,
}: {
  projects: ProjectOption[];
  canCreate?: boolean;
  /** 회사 구성원이면 회사 공유일도 함께 보인다 (연차는 개인 계정도 쓴다) */
  company?: boolean;
  /** 연차 기능 사용 여부. 꺼져 있으면 내 연차와 연차 등록 창을 숨기고, 날짜를 고르면 바로 일정 등록 */
  leave?: boolean;
  /** 주소의 ?project= 값. 처음 열 때 이 프로젝트만 보여 준다. 이때 바꾼 필터는 저장된 필터를 바꾸지 않는다(색상 기준 제외). */
  focusProjectId?: string;
}) {
  const router = useRouter();
  const ref = useRef<FullCalendar>(null);
  const [filters, setFilters] = useState<Filters>(DEFAULT);
  /** 저장된 필터를 읽었는지. 읽은 뒤에 한 번만 불러온다 */
  const [filtersReady, setFiltersReady] = useState(false);
  const [dialog, setDialog] = useState<EventDialogState | null>(null);
  const [isMobile, setIsMobile] = useState(false);
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [daysOff, setDaysOff] = useState<Set<string>>(() => new Set());
  const [leaveSel, setLeaveSel] = useState<LeaveSelection | null>(null);
  const [leaveDetail, setLeaveDetail] = useState<LeaveDetail | null>(null);
  /** 팝오버의 '일정으로': 고른 기간 그대로 일정 등록 창을 연다 */
  const openEventRef = useRef<(() => void) | null>(null);
  const leaveEnabled = canCreate && leave;
  // 연차 미리보기용 지급 · 사용 내역: 미리 받아 두면 날짜를 고르자마자 차감 일수와 잔여를 보여 줄 수 있다
  const [ledger, setLedger] = useState<LeaveLedger | string | null>(null);
  const loadLedger = useCallback(async () => {
    const res = await getLeaveLedger();
    if (res.ok && res.data) setLedger(res.data);
    else setLedger((prev) => (prev && typeof prev !== "string" ? prev : res.ok ? "연차 내역을 불러오지 못했습니다." : res.error));
  }, []);
  useEffect(() => {
    if (!leaveEnabled) return;
    loadLedger();
    // 다른 탭·기기에서 연차를 바꿨을 수 있으니 이 탭으로 돌아오면 다시 받는다
    const onVisible = () => document.visibilityState === "visible" && loadLedger();
    document.addEventListener("visibilitychange", onVisible);
    return () => document.removeEventListener("visibilitychange", onVisible);
  }, [leaveEnabled, loadLedger]);

  // 작은 화면 여부 (640px 미만)
  useEffect(() => {
    const mq = window.matchMedia("(max-width: 639px)");
    const on = () => setIsMobile(mq.matches);
    on();
    mq.addEventListener("change", on);
    return () => mq.removeEventListener("change", on);
  }, []);

  // 저장소에 남아 있는 필터. 프로젝트만 보기 중에도 이것만 저장한다.
  const saved = useRef<Filters>(DEFAULT);
  // 이미 적용한 ?project= 값. projects가 새로 내려와도 같은 값을 다시 적용해 사용자가 바꾼 필터를 덮지 않는다.
  const appliedFocus = useRef<string | null>(null);

  useEffect(() => {
    let next = DEFAULT;
    try {
      const raw = localStorage.getItem(STORAGE);
      if (raw) {
        const { scope, projectIds, statuses, personal, routines, holidays, colorBy } = JSON.parse(raw) as Partial<Filters> & { personal?: boolean };
        const availableIds = projectIds?.filter((id) => projects.some((project) => project.id === id)) ?? [];
        next = {
          scope: scope ?? (personal === false || availableIds.length ? "project" : DEFAULT.scope),
          projectIds: availableIds,
          statuses: statuses ?? DEFAULT.statuses,
          routines: routines ?? DEFAULT.routines,
          holidays: holidays ?? DEFAULT.holidays,
          colorBy: colorBy ?? DEFAULT.colorBy,
        };
      }
    } catch {}
    saved.current = next;
    setFiltersReady(true);
    // 프로젝트 화면에서 넘어오면 그 프로젝트의 일정만, 반복 일정과 모든 상태를 포함해 보여 준다.
    if (focusProjectId && projects.some((project) => project.id === focusProjectId)) {
      if (appliedFocus.current === focusProjectId) return;
      appliedFocus.current = focusProjectId;
      next = { ...next, scope: "project", projectIds: [focusProjectId], statuses: [], routines: true };
    } else {
      appliedFocus.current = null;
    }
    const value = next;
    // projects가 새로 내려올 때마다 다시 실행되므로, 값이 같으면 그대로 둬서 불필요한 다시 불러오기를 막는다
    setFilters((prev) => (JSON.stringify(prev) === JSON.stringify(value) ? prev : value));
  }, [projects, focusProjectId]);

  const update = (patch: Partial<Filters>) =>
    setFilters((f) => {
      const next = { ...f, ...patch };
      // 프로젝트만 보기는 잠깐 보는 화면이다. 이때 고른 범위·프로젝트·상태·반복 일정은 화면에만 쓰고, 색상 기준만 저장한다.
      saved.current = appliedFocus.current ? (patch.colorBy ? { ...saved.current, colorBy: patch.colorBy } : saved.current) : next;
      localStorage.setItem(STORAGE, JSON.stringify(saved.current));
      return next;
    });

  // 조건(기간 · 범위 · 프로젝트 · 상태 · 반복)이 같으면 받아 둔 응답을 다시 쓴다: 공휴일 표시나 색상 기준만 바꿀 때는 서버에 묻지 않는다
  const received = useRef<{ key: string; sentAt: number; data: Promise<CalendarData> } | null>(null);
  // FullCalendar가 부르는 소스가 읽는 필터. 저장된 필터를 읽기 전에는 null이고, 그동안은 불러오지 않는다
  const applied = useRef<Filters | null>(null);
  const redraw = useCallback(() => ref.current?.getApi().refetchEvents(), []);
  /** 끌어서 옮긴 일정(id별). 저장이 끝나기 전에 보낸 요청의 응답에는 옮기기 전 시각이 들어 있을 수 있어, 그릴 때 덮어쓴다 */
  const moves = useRef(new Map<string, { start: string; end: string; savedAt: number | null }>());
  /** 요청을 보낸 때와 저장이 끝난 때의 순서 */
  const clock = useRef(0);
  const refetch = useCallback(() => {
    received.current = null;
    redraw();
  }, [redraw]);
  // 저장된 필터를 읽었을 때 한 번, 그 뒤로는 필터가 바뀔 때마다. 소스를 갈아 끼우지 않아 새 일정이 올 때까지 지금 일정이 남아 있다
  useEffect(() => {
    if (!filtersReady) return;
    applied.current = filters;
    redraw();
  }, [filters, filtersReady, redraw]);
  // 이 화면에서 일정 · 연차를 바꾼 뒤: 액션은 화면을 다시 계산하지 않으므로(refresh: false) 달력만 다시 불러온다
  const changed = useCallback(() => {
    markPagesStale(router.refresh);
    // 저장하는 사이 달력을 떠났다가 돌아왔으면 지금 떠 있는 달력이 받는다
    window.dispatchEvent(new Event(EVENTS_CHANGED));
  }, [router]);
  async function saveMove(info: EventDropArg | EventResizeDoneArg) {
    const it = info.event.extendedProps as CalendarItem;
    const old = info.oldEvent;
    const range = { start: info.event.start!.toISOString(), end: (info.event.end ?? info.event.start)!.toISOString() };
    const move = { ...range, savedAt: null as number | null };
    moves.current.set(it.event.id, move);
    let ok = false;
    try {
      ok = handleResult(await moveEvent(it.event.id, range.start, range.end, { refresh: false }));
    } catch (e) {
      unstable_rethrow(e); // 로그인이 풀려 다른 화면으로 보내는 응답은 Next에 맡긴다
      toast("저장하지 못했습니다. 잠시 후 다시 시도해 주세요.", "error");
    }
    // 저장하는 사이 달력이 다시 그려졌을 수 있어 info.event 대신 지금 떠 있는 일정을 찾는다. 그사이 또 옮겼으면 그 저장이 맡는다
    const now = moves.current.get(it.event.id) === move ? ref.current?.getApi().getEventById(it.key) : null;
    if (ok) {
      move.savedAt = ++clock.current;
      // 다시 불러오기 전에 창을 열어도 옮긴 시각이 보이게 한다. 예전 시각으로 열리면 저장할 때 되돌아간다
      now?.setExtendedProp("event", { ...it.event, ...range });
      changed();
    } else {
      if (moves.current.get(it.event.id) === move) moves.current.delete(it.event.id);
      now?.setDates(old.start!, old.end, { allDay: old.allDay });
      now?.setExtendedProp("event", it.event);
      refetch();
    }
  }
  const closeLeaveSel = useCallback(() => {
    setLeaveSel(null);
    ref.current?.getApi().unselect();
  }, []);
  // 여기서 바꿨거나 상단 '일정 등록'처럼 이 컴포넌트 밖에서 일정을 만들면 다시 불러온다
  useEffect(() => {
    window.addEventListener(EVENTS_CHANGED, refetch);
    return () => window.removeEventListener(EVENTS_CHANGED, refetch);
  }, [refetch]);

  const latest = useRef(0);
  /** 지금 그려 둔 응답과 그때의 필터 · 표시 방법 · 기간 */
  const drawn = useRef<{ filters: string; look: string; start: Date; end: Date; companyDays: CalendarHoliday[]; leaves: CalendarLeave[] } | null>(null);
  const source = useCallback(async (arg: EventSourceFuncArg): Promise<EventInput[]> => {
    const f = applied.current;
    if (!f) return [];
    const request = ++latest.current;
    const key = calendarSearchParams({ start: arg.start, end: arg.end, ...f });
    if (received.current?.key !== key) {
      const entry = { key, sentAt: ++clock.current, data: fetchCalendar(key) };
      received.current = entry;
      // 실패한 응답은 남겨 두지 않는다
      entry.data.catch(() => received.current === entry && (received.current = null));
    }
    // 이 기간을 이미 그려 두었는가. 월에서 주로 바꾸면 FullCalendar가 묻지 않고 받아 둔 일정을 쓰므로 기간은 더 넓을 수 있다
    const params = new URLSearchParams(key);
    params.delete("start");
    params.delete("end");
    const filterKey = params.toString();
    const before = drawn.current && drawn.current.start <= arg.start && drawn.current.end >= arg.end ? drawn.current : null;
    const sameFilters = before?.filters === filterKey;
    const look = `${f.holidays}:${f.colorBy}`;
    const { sentAt, data: response } = received.current!;
    let data: CalendarData;
    try {
      data = await response;
      // 저장이 끝난 뒤에 보낸 요청이면 응답에 옮긴 시각이 들어 있다
      for (const [id, m] of moves.current) if (m.savedAt !== null && m.savedAt < sentAt) moves.current.delete(id);
      if (request === latest.current && !(data.companyDays && data.leaves)) {
        received.current = null; // 다음에 그릴 때 다시 받는다
        toast("회사 공유일이나 연차를 불러오지 못했습니다. 잠시 후 다시 시도해 주세요.", "error");
      }
    } catch (e) {
      if (request === latest.current) toast("일정을 불러오지 못했습니다. 잠시 후 다시 시도해 주세요.", "error");
      // 그려 둔 것이 있으면 FullCalendar가 지금 화면(방금 옮긴 일정 포함)을 그대로 둔다
      if (sameFilters && before?.look === look) throw e;
      // 공휴일 표시나 색상 기준을 바꿨으면 지금 화면의 일정으로 다시 그리고, 처음 여는 달이면 빈 달로 보이지 않게 법정 공휴일은 그린다
      console.error(e);
      data = { events: sameFilters ? shownItems(ref.current) : [], companyDays: null, leaves: null };
    }
    // 읽지 못한 공유일 · 연차는 그려 둔 것을 쓴다 (필터와 상관없다)
    const events = data.events.map((it) => {
      const m = moves.current.get(it.event.id);
      return m ? { ...it, occurrenceStart: m.start, occurrenceEnd: m.end, event: { ...it.event, start: m.start, end: m.end } } : it;
    });
    const companyDays = data.companyDays ?? before?.companyDays ?? [];
    const leaves = data.leaves ?? before?.leaves ?? [];
    if (request === latest.current) drawn.current = { filters: filterKey, look, start: arg.start, end: arg.end, companyDays, leaves };
    // 공휴일 · 회사 공유일: 공휴일은 모두, 회사 공유일은 같은 회사 구성원에게만 보이고, 범위·상태 필터와 무관하게 '공휴일' 체크만 따른다
    const holidays = f.holidays ? [...statutoryHolidays(arg.start, arg.end), ...companyDays] : [];
    // 그사이 다른 달로 넘겼거나 필터를 바꿨으면 늦게 온 응답으로 날짜를 칠하지 않는다 (일정은 FullCalendar가 버린다)
    if (request === latest.current) {
      const off = new Set<string>();
      for (const h of holidays.filter(isDayOff)) for (let d = h.start; d < h.end; d = nextDay(d)) off.add(d);
      // 같은 날짜들이면 상태를 바꾸지 않는다 (불필요한 다시 그리기 방지)
      setDaysOff((prev) => (prev.size === off.size && [...off].every((d) => prev.has(d)) ? prev : off));
    }
    // 내 연차는 필터와 상관없이 항상 보인다
    return [...holidays.map(holidayInput), ...leaves.map(leaveInput), ...events.map((it) => eventInput(it, f.colorBy))];
  }, []);
  // 매 렌더마다 새 배열을 넘기면 FullCalendar가 소스가 바뀐 줄 알고 다시 불러와 무한 반복된다
  const eventSources = useMemo(() => [{ events: source }], [source]);

  const toggle = <T,>(list: T[], v: T) => (list.includes(v) ? list.filter((x) => x !== v) : [...list, v]);
  const filterCount = filters.statuses.length + (filters.scope === "project" ? filters.projectIds.length : 0);

  return (
    <div className="space-y-3">
      <div role="group" aria-label="일정 범위" className="flex flex-wrap items-center gap-1.5">
        {(Object.keys(SCOPES) as Scope[]).map((scope) => (
          <Chip key={scope} active={filters.scope === scope} onClick={() => update({ scope })}>
            {SCOPES[scope]}
          </Chip>
        ))}
      </div>
      <div className="flex items-center gap-2 sm:hidden">
        <button
          type="button"
          onClick={() => setFiltersOpen((o) => !o)}
          aria-expanded={filtersOpen}
          className="inline-flex h-10 items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 text-sm font-medium text-slate-700 shadow-control transition active:scale-[0.97]"
        >
          <SlidersHorizontal size={15} /> 필터
          {filterCount > 0 && (
            <span className="animate-pop rounded-full bg-brand-600 px-1.5 text-xs font-medium text-white tabular-nums">
              {filterCount}
            </span>
          )}
          <ChevronDown size={14} className={clsx("transition-transform duration-200", filtersOpen && "rotate-180")} />
        </button>
        {canCreate && (
          <Button className="ml-auto" onClick={() => setDialog({ mode: "create", defaults: { projectId: null } })}>
            <Plus size={15} /> 일정
          </Button>
        )}
      </div>
      <div
        className={clsx(
          "flex-wrap items-center gap-x-4 gap-y-3 rounded-xl border border-slate-200 bg-white px-4 py-3 text-sm shadow-card sm:flex sm:gap-y-2",
          filtersOpen ? "flex max-sm:animate-fade-down" : "hidden",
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
        {filters.scope === "project" && (
          <div className="flex min-w-0 flex-wrap items-center gap-1.5">
            <span className="mr-1 text-xs font-medium text-slate-500">프로젝트 선택</span>
            {projects.length > 0 && (
              <Chip active={filters.projectIds.length === 0} onClick={() => update({ projectIds: [] })}>모든 프로젝트</Chip>
            )}
            {projects.map((p) => (
              <Chip key={p.id} active={filters.projectIds.includes(p.id)} onClick={() => update({ projectIds: toggle(filters.projectIds, p.id) })}>
                <ColorDot color={p.color} /> <span className={metaText}>{p.name}</span>
              </Chip>
            ))}
            {projects.length === 0 && <span className="text-xs text-slate-400">없음</span>}
          </div>
        )}
        <div className="flex flex-wrap items-center gap-3 text-xs text-slate-600">
          <label className="flex cursor-pointer items-center gap-1.5">
            <input type="checkbox" checked={filters.routines} onChange={(e) => update({ routines: e.target.checked })} />
            반복 일정
          </label>
          <label className="flex cursor-pointer items-center gap-1.5">
            <input type="checkbox" checked={filters.holidays} onChange={(e) => update({ holidays: e.target.checked })} />
            {company ? "공휴일·회사 공유일" : "공휴일"}
          </label>
          <select
            value={filters.colorBy}
            onChange={(e) => update({ colorBy: e.target.value as Filters["colorBy"] })}
            className="select-chevron h-8 rounded-lg border border-slate-200 bg-white pl-2.5 pr-7 transition-colors hover:border-slate-300"
            aria-label="색상 기준"
          >
            <option value="status">상태별 색</option>
            <option value="project">프로젝트별 색</option>
          </select>
          {filterCount > 0 && (
            <button className="text-brand-600 hover:underline" onClick={() => update({ statuses: [], projectIds: [] })}>
              필터 초기화
            </button>
          )}
        </div>
        {canCreate && (
          <Button size="sm" className="ml-auto max-sm:hidden" onClick={() => setDialog({ mode: "create", defaults: { projectId: null } })}>
            <Plus size={14} /> 일정
          </Button>
        )}
      </div>

      <div className="-mx-4 animate-fade-in border-y border-slate-200 bg-white px-2 py-3 sm:mx-0 sm:rounded-xl sm:border sm:p-4 sm:shadow-card">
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
          allDayText="종일"
          noEventsText="일정이 없습니다."
          height="auto"
          dayMaxEvents={isMobile ? 2 : 4}
          moreLinkText={(n) => `+${n}`}
          displayEventTime={!isMobile}
          longPressDelay={300}
          nowIndicator
          selectable={canCreate}
          eventSources={eventSources}
          eventOrder="order,start,-duration,allDay,title"
          dayCellClassNames={(arg) => (daysOff.has(ymd(arg.date)) ? ["allo-day-off"] : [])}
          eventTimeFormat={{ hour: "2-digit", minute: "2-digit", hour12: false }}
          select={(info) => {
            const openEvent = () =>
              setDialog({
                mode: "create",
                defaults: { start: info.start.toISOString(), end: info.end.toISOString(), allDay: info.allDay, projectId: null },
              });
            // 월 보기에서 날짜를 고르면 연차 등록 팝오버, 그 밖(주·일 보기의 시간 선택)은 바로 일정 등록
            if (!leaveEnabled || info.view.type !== "dayGridMonth") return openEvent();
            const last = new Date(info.end);
            last.setDate(last.getDate() - 1);
            const pt = info.jsEvent as MouseEvent | null;
            const box = (pt?.target as HTMLElement | null)?.closest(".fc-daygrid-day")?.getBoundingClientRect();
            setLeaveSel({
              start: ymd(info.start),
              end: ymd(last),
              x: pt?.clientX ?? (box ? box.left + box.width / 2 : window.innerWidth / 2),
              y: box ? box.bottom : (pt?.clientY ?? window.innerHeight / 3),
            });
            openEventRef.current = openEvent;
          }}
          eventClick={(info) => {
            const leave = info.event.extendedProps.leave as CalendarLeave | undefined;
            if (leave) return setLeaveDetail(leave);
            const holiday = info.event.extendedProps.holiday as CalendarHoliday | undefined;
            if (holiday) {
              // 공휴일·공유일은 편집 창 대신 이름(과 설명)만 알려 준다. 공유일 편집은 설정 → 회사 관리
              toast(holiday.description ? `${holiday.title} · ${holiday.description}` : holiday.title);
              return;
            }
            const it = info.event.extendedProps as CalendarItem;
            setDialog({ mode: "edit", event: it.event, occurrenceStart: it.isRecurring ? it.occurrenceStart : undefined, readOnly: !it.canEdit });
          }}
          eventDrop={saveMove}
          eventResize={saveMove}
        />
      </div>
      {leaveSel && (
        <LeaveSelectPopover
          key={`${leaveSel.start}:${leaveSel.end}`}
          sel={leaveSel}
          ledger={ledger}
          onClose={closeLeaveSel}
          onSchedule={() => {
            const open = openEventRef.current;
            closeLeaveSel();
            open?.();
          }}
          onRegistered={() => {
            closeLeaveSel();
            changed();
            loadLedger();
          }}
          onRejected={loadLedger}
        />
      )}
      <LeaveDetailDialog
        leave={leaveDetail}
        onClose={() => setLeaveDetail(null)}
        onCanceled={() => {
          setLeaveDetail(null);
          changed();
          loadLedger();
        }}
      />
      <EventDialog
        state={dialog}
        projects={projects}
        onClose={() => setDialog(null)}
        onSaved={changed}
        onRejected={refetch}
        skipRefresh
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
        "inline-flex max-w-full items-center gap-1.5 h-7 rounded-md border px-2.5 text-xs font-medium transition active:scale-95",
        active ? "border-brand-300 bg-brand-50 text-brand-700" : "border-slate-200 bg-white text-slate-600 hover:border-slate-300 hover:bg-slate-50",
      )}
    >
      {children}
    </button>
  );
}
