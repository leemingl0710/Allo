"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { createEvent, deleteEvent, updateEvent } from "@/server/actions/events";
import { getEventDescription, getEventMemos, getProjectMembersForForm } from "@/server/actions/reads";
import { createMemo } from "@/server/actions/memos";
import { Button, Field, Input, Modal, Select, Textarea, Badge, modalFooter } from "@/components/ui";
import { handleResult, toast } from "@/components/toast";
import { MEMO_KIND_META, REMIND_OPTIONS, STATUS_META, STATUS_ORDER } from "@/lib/constants";
import { addDays, formatDateTime, fromLocalInput, startOfAppDay, toLocalInput } from "@/lib/dates";
import { buildRrule, describeRrule, parseRrule } from "@/lib/recurrence";
import { RepeatEditor, type RepeatValue } from "./repeat-editor";
import type { EventDTO, ProjectOption } from "./types";

/** 다른 곳(상단 일정 등록 등)에서 일정이 바뀌었을 때 window로 보내는 이벤트 이름 */
export const EVENTS_CHANGED = "allo:events-changed";

export type EventDialogState =
  | { mode: "create"; defaults?: Partial<Pick<EventDTO, "start" | "end" | "allDay" | "projectId" | "rrule">> }
  | { mode: "edit"; event: EventDTO; occurrenceStart?: string; readOnly?: boolean };

export function EventDialog({
  state,
  onClose,
  onSaved,
  onRejected,
  skipRefresh,
  projects,
  routine,
}: {
  state: EventDialogState | null;
  /** 창을 닫을 때. 취소 · 저장 · 삭제 모두 */
  onClose: () => void;
  /** 일정을 저장하거나 삭제했을 때만 (이어서 onClose도 부른다) */
  onSaved?: () => void;
  /** 서버가 저장·삭제를 거절했을 때: 그사이 다른 사람이 바꾸거나 지웠을 수 있으니 목록을 다시 받는다 */
  onRejected?: () => void;
  /** 달력처럼 일정을 직접 다시 불러오는 화면: 액션이 화면 전체를 다시 계산하지 않게 한다 */
  skipRefresh?: boolean;
  projects: ProjectOption[];
  /** 루틴 화면에서 열면 반복 설정을 기본으로 */
  routine?: boolean;
}) {
  const title = !state ? "" : state.mode === "create" ? (routine ? "새 루틴" : "새 일정") : state.readOnly ? "일정 보기" : "일정 수정";
  return (
    <Modal open={!!state} onClose={onClose} title={title} wide>
      {state && <EventForm key={JSON.stringify(state)} state={state} onClose={onClose} onSaved={onSaved} onRejected={onRejected} skipRefresh={skipRefresh} projects={projects} routine={routine} />}
    </Modal>
  );
}

function defaultRange() {
  const now = new Date();
  const s = new Date(Math.ceil(now.getTime() / 3_600_000) * 3_600_000);
  return { start: s.toISOString(), end: new Date(s.getTime() + 3_600_000).toISOString() };
}

function EventForm({
  state,
  onClose,
  onSaved,
  onRejected,
  skipRefresh,
  projects,
  routine,
}: {
  state: EventDialogState;
  onClose: () => void;
  onSaved?: () => void;
  onRejected?: () => void;
  skipRefresh?: boolean;
  projects: ProjectOption[];
  routine?: boolean;
}) {
  const ev = state.mode === "edit" ? state.event : null;
  const readOnly = state.mode === "edit" && !!state.readOnly;
  const init = ev ?? { ...defaultRange(), allDay: false, projectId: null, rrule: null, ...(state.mode === "create" ? state.defaults : {}) };

  const [title, setTitle] = useState(ev?.title ?? "");
  // null: 목록에 설명이 없어 읽는 중이다. 빈 설명으로 덮어쓰지 않게 다 읽을 때까지 저장을 막는다
  const [description, setDescription] = useState<string | null>(ev ? ev.description ?? null : "");
  const [descriptionTry, setDescriptionTry] = useState(0);
  const [descriptionFailed, setDescriptionFailed] = useState(false);
  const [allDay, setAllDay] = useState(init.allDay ?? false);
  const [start, setStart] = useState(toLocalInput(init.start!, init.allDay));
  // 종일 일정의 end는 "다음날 0시(배타)"로 저장 → 입력에는 마지막 날을 보여준다
  const [end, setEnd] = useState(
    init.allDay ? toLocalInput(addDays(new Date(init.end!), -1), true) : toLocalInput(init.end!, false),
  );
  const [status, setStatus] = useState<EventDTO["status"]>(ev?.status ?? "TODO");
  const [projectId, setProjectId] = useState(init.projectId ?? "");
  const [assigneeId, setAssigneeId] = useState(ev?.assigneeId ?? "");
  const [remind, setRemind] = useState(ev?.remindMinutesBefore?.toString() ?? (routine ? "10" : ""));
  const [repeat, setRepeat] = useState<RepeatValue>(
    init.rrule ? parseRrule(init.rrule) : routine ? { freq: "WEEKLY", interval: 1, weekdays: [], until: null } : null,
  );
  const [members, setMembers] = useState<{ id: string; name: string }[]>([]);
  const [memos, setMemos] = useState<{ id: string; title: string; kind: keyof typeof MEMO_KIND_META }[]>([]);
  const [newMemo, setNewMemo] = useState("");
  const [busy, setBusy] = useState(false);

  // 서버 액션은 차례로 실행되므로 저장에 필요한 설명을 가장 먼저 읽는다
  useEffect(() => {
    if (!ev || ev.description !== undefined) return;
    let stale = false;
    setDescriptionFailed(false);
    getEventDescription(ev.id)
      .then((text) => {
        if (stale) return;
        if (text !== null) return setDescription(text);
        // 목록을 받은 뒤에 다른 사람이 지웠다
        toast("일정을 찾을 수 없습니다. 이미 삭제되었을 수 있습니다.", "error");
        onRejected?.();
        onClose();
      })
      .catch(() => !stale && setDescriptionFailed(true));
    return () => {
      stale = true;
    };
    // 콜백은 매번 새로 와도 다시 읽지 않는다
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ev, descriptionTry]);

  useEffect(() => {
    if (!projectId) return setMembers([]);
    getProjectMembersForForm(projectId).then(setMembers).catch(() => setMembers([]));
  }, [projectId]);

  useEffect(() => {
    if (ev) getEventMemos(ev.id).then(setMemos).catch(() => {});
  }, [ev]);

  function toggleAllDay(v: boolean) {
    setAllDay(v);
    setStart((s) => (v ? s.slice(0, 10) : `${s.slice(0, 10)}T09:00`));
    setEnd((s) => (v ? s.slice(0, 10) : `${s.slice(0, 10)}T10:00`));
  }

  const refreshOption = { refresh: !skipRefresh };
  function saved() {
    onSaved?.();
    onClose();
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (description === null) return;
    const s = fromLocalInput(start);
    const en = allDay ? addDays(startOfAppDay(fromLocalInput(end)), 1) : fromLocalInput(end);
    const input = {
      title,
      description,
      start: s.toISOString(),
      end: en.toISOString(),
      allDay,
      status,
      rrule: repeat ? buildRrule(repeat) : null,
      remindMinutesBefore: remind === "" ? null : Number(remind),
      projectId: projectId || null,
      assigneeId: assigneeId || null,
    };
    setBusy(true);
    const res = ev ? await updateEvent(ev.id, input, refreshOption) : await createEvent(input, refreshOption);
    setBusy(false);
    if (handleResult(res, ev ? "저장했습니다." : "추가했습니다.")) saved();
    else onRejected?.();
  }

  async function remove(onlyOccurrence: boolean) {
    if (!ev) return;
    const msg = onlyOccurrence ? "이 회차만 삭제할까요?" : ev.rrule ? "반복 일정 전체를 삭제할까요?" : "이 일정을 삭제할까요?";
    if (!confirm(msg)) return;
    const occ = state.mode === "edit" ? state.occurrenceStart : undefined;
    if (handleResult(await deleteEvent(ev.id, onlyOccurrence ? occ : undefined, refreshOption), "삭제했습니다.")) saved();
    else onRejected?.();
  }

  async function addMemo() {
    if (!ev || !newMemo.trim()) return;
    const res = await createMemo({ title: newMemo.trim(), kind: "WORKLOG", eventId: ev.id, projectId: ev.projectId });
    if (handleResult(res, "메모를 추가했습니다.")) {
      setNewMemo("");
      setMemos(await getEventMemos(ev.id));
    }
  }

  const editableProjects = projects.filter((p) => p.role !== "VIEWER" || p.id === projectId);

  return (
    <form onSubmit={submit} className="space-y-4">
      <fieldset disabled={readOnly} className="min-w-0 space-y-4">
        <Field label="제목">
          <Input value={title} onChange={(e) => setTitle(e.target.value)} required maxLength={200} autoFocus />
        </Field>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="프로젝트">
            <Select value={projectId} onChange={(e) => { setProjectId(e.target.value); setAssigneeId(""); }}>
              <option value="">개인 일정</option>
              {editableProjects.map((p) => (
                <option key={p.id} value={p.id}>{p.name}</option>
              ))}
            </Select>
          </Field>
          <Field label="상태">
            <Select value={status} onChange={(e) => setStatus(e.target.value as EventDTO["status"])}>
              {STATUS_ORDER.map((s) => (
                <option key={s} value={s}>{STATUS_META[s].label}</option>
              ))}
            </Select>
          </Field>
        </div>
        <label className="flex cursor-pointer items-center gap-2 text-sm">
          <input type="checkbox" checked={allDay} onChange={(e) => toggleAllDay(e.target.checked)} />
          종일
        </label>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="시작">
            <Input type={allDay ? "date" : "datetime-local"} value={start} onChange={(e) => setStart(e.target.value)} required />
          </Field>
          <Field label={allDay ? "종료일" : "종료(마감)"}>
            <Input type={allDay ? "date" : "datetime-local"} value={end} onChange={(e) => setEnd(e.target.value)} required />
          </Field>
        </div>
        <Field label="반복">
          <RepeatEditor value={repeat} onChange={setRepeat} />
        </Field>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="알림">
            <Select value={remind} onChange={(e) => setRemind(e.target.value)}>
              {REMIND_OPTIONS.map((o) => (
                <option key={o.value} value={o.value}>{o.label}</option>
              ))}
            </Select>
          </Field>
          {projectId && (
            <Field label="담당자">
              <Select value={assigneeId} onChange={(e) => setAssigneeId(e.target.value)}>
                <option value="">없음</option>
                {members.map((m) => (
                  <option key={m.id} value={m.id}>{m.name}</option>
                ))}
              </Select>
            </Field>
          )}
        </div>
        <Field label="설명">
          <Textarea
            value={description ?? ""}
            onChange={(e) => setDescription(e.target.value)}
            rows={3}
            disabled={description === null}
            placeholder={description === null && !descriptionFailed ? "불러오는 중…" : undefined}
          />
        </Field>
      </fieldset>
      {descriptionFailed && (
        <div role="alert" className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">
          <span>설명을 불러오지 못했습니다.{!readOnly && " 불러온 뒤에 저장할 수 있습니다."}</span>
          <Button type="button" variant="secondary" size="sm" onClick={() => setDescriptionTry((n) => n + 1)}>다시 시도</Button>
        </div>
      )}

      {ev && (
        <div className="space-y-2 rounded-lg border border-slate-200 bg-slate-50 p-4">
          <p className="text-label font-medium text-slate-700">연결된 메모</p>
          {memos.length === 0 && <p className="text-xs text-slate-400">아직 없습니다.</p>}
          <ul className="space-y-1">
            {memos.map((m) => (
              <li key={m.id} className="flex items-center gap-2 text-sm">
                <Badge className={MEMO_KIND_META[m.kind].cls}>{MEMO_KIND_META[m.kind].label}</Badge>
                <Link href={`/memos?open=${m.id}`} prefetch={false} className="truncate hover:underline">{m.title}</Link>
              </li>
            ))}
          </ul>
          {!readOnly && (
            <div className="flex gap-2">
              <Input
                value={newMemo}
                onChange={(e) => setNewMemo(e.target.value)}
                placeholder="작업 노트 빠르게 추가"
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault();
                    addMemo();
                  }
                }}
              />
              <Button type="button" variant="secondary" onClick={addMemo}>추가</Button>
            </div>
          )}
        </div>
      )}

      {ev?.rrule && (
        <p className="text-xs text-slate-500">
          반복: {describeRrule(ev.rrule)}
          {state.mode === "edit" && state.occurrenceStart && ` · 이 회차: ${formatDateTime(state.occurrenceStart)}`}
          {" "}— 수정 내용은 반복 일정 전체에 적용됩니다.
        </p>
      )}

      <div className={modalFooter}>
        <div className="flex gap-2">
          {ev && !readOnly && ev.rrule && state.mode === "edit" && state.occurrenceStart && (
            <Button type="button" variant="secondary" onClick={() => remove(true)}>이 회차만 삭제</Button>
          )}
          {ev && !readOnly && (
            <Button type="button" variant="ghost" className="text-red-600 hover:bg-red-50" onClick={() => remove(false)}>
              {ev.rrule ? "전체 삭제" : "삭제"}
            </Button>
          )}
        </div>
        <div className="flex gap-2">
          <Button type="button" variant="secondary" onClick={onClose}>{readOnly ? "닫기" : "취소"}</Button>
          {!readOnly && <Button type="submit" disabled={busy || description === null}>{ev ? "저장" : "추가"}</Button>}
        </div>
      </div>
    </form>
  );
}
