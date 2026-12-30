export type EventDTO = {
  id: string;
  title: string;
  /** 없으면 목록이 설명을 싣지 않은 것이다. 일정 창이 열릴 때 읽는다 */
  description?: string;
  start: string;
  end: string;
  allDay: boolean;
  status: "TODO" | "IN_PROGRESS" | "QA" | "DONE";
  rrule: string | null;
  remindMinutesBefore: number | null;
  projectId: string | null;
  assigneeId: string | null;
};

export type ProjectOption = { id: string; name: string; color: string; role: string };

export function toEventDTO(e: {
  id: string;
  title: string;
  description?: string;
  start: Date;
  end: Date;
  allDay: boolean;
  status: EventDTO["status"];
  rrule: string | null;
  remindMinutesBefore: number | null;
  projectId: string | null;
  assigneeId: string | null;
}): EventDTO {
  return {
    id: e.id,
    title: e.title,
    ...(e.description === undefined ? {} : { description: e.description }),
    start: e.start.toISOString(),
    end: e.end.toISOString(),
    allDay: e.allDay,
    status: e.status,
    rrule: e.rrule,
    remindMinutesBefore: e.remindMinutesBefore,
    projectId: e.projectId,
    assigneeId: e.assigneeId,
  };
}
