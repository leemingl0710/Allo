"use client";

import clsx from "clsx";
import { Plus } from "lucide-react";
import { memo, useCallback, useState } from "react";
import { setEventStatus } from "@/server/actions/events";
import { Badge, ColorDot, metaText } from "@/components/ui";
import { handleResult } from "@/components/toast";
import { STATUS_META, STATUS_ORDER, type Status } from "@/lib/constants";
import { dday, displayEnd, formatRange } from "@/lib/dates";
import { describeRrule } from "@/lib/recurrence";
import { EventDialog, type EventDialogState } from "@/components/event/event-dialog";
import type { EventDTO, ProjectOption } from "@/components/event/types";
import { MoreDone } from "./more-done";

type Item = EventDTO & { assignee: { name: string } | null };

async function changeStatus(event: Item, status: Status) {
  if (event.status === status) return;
  handleResult(await setEventStatus(event.id, status), `'${STATUS_META[status].label}'(으)로 변경했습니다.`);
}

/** 상태별 칸반: 카드를 끌어서 상태 변경. '완료' 열은 최근 것만 오고 doneTotal이 전체 개수다 */
export function Kanban({
  events,
  doneTotal,
  projects,
  projectId,
  canEdit,
}: {
  events: Item[];
  doneTotal: number;
  projects: ProjectOption[];
  projectId: string;
  canEdit: boolean;
}) {
  const [dialog, setDialog] = useState<EventDialogState | null>(null);
  const [dragOver, setDragOver] = useState<Status | null>(null);

  const open = useCallback((event: Item) => setDialog({ mode: "edit", event, readOnly: !canEdit }), [canEdit]);
  function drop(status: Status, id: string) {
    setDragOver(null);
    const ev = events.find((e) => e.id === id);
    if (ev) void changeStatus(ev, status);
  }

  return (
    <>
      <p className="mb-2 text-xs text-slate-400 md:hidden">← 옆으로 넘겨서 다른 상태를 볼 수 있어요. 카드의 상태는 아래 선택 상자로 바꿉니다.</p>
      <div className="-mx-4 flex snap-x snap-mandatory scroll-px-4 gap-3 overflow-x-auto px-4 pb-2 md:mx-0 md:grid md:grid-cols-4 md:overflow-visible md:px-0">
        {STATUS_ORDER.map((s) => {
          const items = events.filter((e) => e.status === s);
          return (
            <section
              key={s}
              aria-label={`${STATUS_META[s].label} 열`}
              onDragOver={(e) => {
                if (!canEdit) return;
                e.preventDefault();
                setDragOver(s);
              }}
              onDragLeave={() => setDragOver(null)}
              onDrop={(e) => drop(s, e.dataTransfer.getData("text/plain"))}
              className={clsx(
                "min-h-40 w-[82%] shrink-0 snap-start rounded-xl p-2 transition duration-200 sm:w-[45%] md:w-auto",
                dragOver === s ? "bg-brand-50 ring-2 ring-brand-400" : "bg-slate-100/80",
              )}
            >
              <div className="mb-1 flex h-8 items-center gap-2 px-2">
                <ColorDot color={STATUS_META[s].color} />
                <span className="text-sm font-semibold">{STATUS_META[s].label}</span>
                <span className="text-xs text-slate-500 tabular-nums">{s === "DONE" ? doneTotal : items.length}</span>
                {canEdit && s === "TODO" && (
                  <button
                    className="ml-auto rounded-md p-1 text-slate-500 transition hover:bg-white hover:text-slate-800 active:scale-90"
                    onClick={() => setDialog({ mode: "create", defaults: { projectId } })}
                    aria-label="일정 추가"
                  >
                    <Plus size={15} />
                  </button>
                )}
              </div>
              <div className="stagger space-y-2">
                {items.map((e) => (
                  <KanbanCard key={e.id} event={e} canEdit={canEdit} onOpen={open} onStatus={changeStatus} />
                ))}
                {s === "DONE" && <MoreDone shown={items.length} total={doneTotal} />}
              </div>
            </section>
          );
        })}
      </div>
      <EventDialog state={dialog} onClose={() => setDialog(null)} projects={projects} />
    </>
  );
}

/** 카드를 끌어 열을 지나거나 창을 열 때 카드 전체를 다시 그리지 않는다 */
const KanbanCard = memo(function KanbanCard({
  event: e,
  canEdit,
  onOpen,
  onStatus,
}: {
  event: Item;
  canEdit: boolean;
  onOpen: (event: Item) => void;
  onStatus: (event: Item, status: Status) => void;
}) {
  return (
    <div
      draggable={canEdit}
      onDragStart={(ev) => ev.dataTransfer.setData("text/plain", e.id)}
      onClick={() => onOpen(e)}
      className="cursor-pointer rounded-lg border border-slate-200 bg-white p-3 text-sm shadow-control transition duration-200 hover:-translate-y-0.5 hover:border-slate-300 hover:shadow-raised active:scale-[0.99]"
    >
      <p className="break-words font-medium">{e.title}</p>
      <p className="mt-1 text-xs text-slate-500 tabular-nums">
        {e.rrule ? `↻ ${describeRrule(e.rrule)}` : formatRange(e)}
      </p>
      <div className="mt-2 flex items-center gap-2 text-xs">
        {!e.rrule && e.status !== "DONE" && (
          <Badge className={displayEnd(e) < new Date() ? "bg-red-50 text-red-700" : "bg-slate-100 text-slate-600"}>
            마감 {dday(displayEnd(e))}
          </Badge>
        )}
        {e.assignee && <span className={clsx("text-slate-500", metaText)}>@{e.assignee.name}</span>}
      </div>
      {canEdit && (
        <select
          value={e.status}
          onClick={(ev) => ev.stopPropagation()}
          onChange={(ev) => onStatus(e, ev.target.value as Status)}
          className="select-chevron mt-3 h-8 w-full rounded-lg border border-slate-200 bg-white pl-2.5 pr-7 text-xs md:hidden"
          aria-label="상태 변경"
        >
          {STATUS_ORDER.map((x) => (
            <option key={x} value={x}>{STATUS_META[x].label}</option>
          ))}
        </select>
      )}
    </div>
  );
});
