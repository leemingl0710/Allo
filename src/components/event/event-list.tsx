"use client";

import { Plus } from "lucide-react";
import { useState } from "react";
import { Badge, Button, ColorDot, Empty } from "@/components/ui";
import { STATUS_META } from "@/lib/constants";
import { dday, displayEnd, formatDate, formatTime, startOfAppDay } from "@/lib/dates";
import { describeRrule } from "@/lib/recurrence";
import { EventDialog, type EventDialogState } from "./event-dialog";
import type { EventDTO, ProjectOption } from "./types";

export type EventListItem = {
  key: string;
  event: EventDTO;
  occurrenceStart?: string;
  occurrenceEnd?: string;
  project: { id: string; name: string; color: string } | null;
  canEdit: boolean;
};

/** 클릭하면 편집 모달이 열리는 일정 목록 */
export function EventList({
  items,
  projects,
  mode = "time",
  empty,
  addLabel,
  routine,
  title,
}: {
  items: EventListItem[];
  projects: ProjectOption[];
  mode?: "time" | "deadline" | "routine";
  empty: string;
  addLabel?: string;
  routine?: boolean;
  /** 지정하면 제목 줄 오른쪽에 추가 버튼을 둔다 */
  title?: React.ReactNode;
}) {
  const [dialog, setDialog] = useState<EventDialogState | null>(null);
  return (
    <>
      {(title || addLabel) && (
        <div className="mb-3 flex items-center justify-between gap-2">
          <h2 className="flex items-center gap-2 text-sm font-semibold">{title}</h2>
          {addLabel && (
            <Button size="sm" onClick={() => setDialog({ mode: "create" })}>
              <Plus size={14} /> {addLabel}
            </Button>
          )}
        </div>
      )}
      {items.length === 0 ? (
        <Empty>{empty}</Empty>
      ) : (
        <ul className="divide-y divide-slate-100">
          {items.map((it) => {
            const s = it.occurrenceStart ?? it.event.start;
            const e = displayEnd({ end: it.occurrenceEnd ?? it.event.end, allDay: it.event.allDay });
            const multiDay = startOfAppDay(new Date(s)).getTime() !== startOfAppDay(e).getTime();
            return (
              <li key={it.key}>
                <button
                  className="flex w-full items-center gap-3 py-2.5 text-left hover:bg-slate-50"
                  onClick={() =>
                    setDialog({ mode: "edit", event: it.event, occurrenceStart: it.event.rrule ? it.occurrenceStart : undefined, readOnly: !it.canEdit })
                  }
                >
                  <span className="w-[5.5rem] shrink-0 text-xs leading-snug text-slate-500 sm:w-24">
                    {mode === "time" &&
                      (multiDay ? (
                        <>
                          {it.event.allDay ? formatDate(s) : `${formatDate(s)} ${formatTime(s)}`}
                          <br />~ {it.event.allDay ? formatDate(e) : `${formatDate(e)} ${formatTime(e)}`}
                        </>
                      ) : it.event.allDay ? (
                        "종일"
                      ) : (
                        `${formatTime(s)}–${formatTime(e)}`
                      ))}
                    {mode === "deadline" && (
                      <>
                        {formatDate(e)}
                        <br />
                        <span className="font-semibold text-amber-600">{dday(e)}</span>
                      </>
                    )}
                    {mode === "routine" && (it.event.allDay ? "종일" : formatTime(it.event.start))}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm font-medium">{it.event.title}</span>
                    <span className="flex items-center gap-x-1.5 text-xs text-slate-400 max-sm:flex-wrap">
                      {it.project ? (
                        <span className="flex max-w-full items-center gap-1.5">
                          <ColorDot color={it.project.color} className="size-2" /> <span className="max-sm:truncate">{it.project.name}</span>
                        </span>
                      ) : (
                        "개인"
                      )}
                      {it.event.rrule && <span>· ↻ {describeRrule(it.event.rrule)}</span>}
                    </span>
                  </span>
                  {mode !== "routine" && <Badge className={STATUS_META[it.event.status].bg}>{STATUS_META[it.event.status].label}</Badge>}
                </button>
              </li>
            );
          })}
        </ul>
      )}
      <EventDialog state={dialog} onClose={() => setDialog(null)} projects={projects} routine={routine} />
    </>
  );
}
