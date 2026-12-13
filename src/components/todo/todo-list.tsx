"use client";

import clsx from "clsx";
import { Pencil, Plus, Trash2 } from "lucide-react";
import { useEffect, useState } from "react";
import { createTodo, deleteTodo, toggleTodo, updateTodo } from "@/server/actions/todos";
import { getProjectMembersForForm } from "@/server/actions/reads";
import { Badge, Button, ColorDot, Empty, Field, Input, Modal, Select, modalFooter } from "@/components/ui";
import { handleResult } from "@/components/toast";
import { PRIORITY_META } from "@/lib/constants";
import { dday, formatDate, fromLocalInput, startOfAppDay, toLocalInput } from "@/lib/dates";

export type TodoDTO = {
  id: string;
  title: string;
  done: boolean;
  dueDate: string | null;
  priority: keyof typeof PRIORITY_META;
  projectId: string | null;
  eventId: string | null;
  assigneeId: string | null;
  assignee?: { id: string; name: string } | null;
  event?: { id: string; title: string } | null;
  project?: { id: string; name: string; color: string } | null;
  /** 여러 프로젝트가 섞인 목록에서 항목별 편집 가능 여부 (없으면 목록의 canEdit을 따름) */
  canEdit?: boolean;
};

type EventOpt = { id: string; title: string };

export function TodoList({
  todos,
  projectId = null,
  canEdit,
  events = [],
  showProject,
  quickAdd,
  hideFilter,
}: {
  todos: TodoDTO[];
  projectId?: string | null;
  canEdit: boolean;
  events?: EventOpt[];
  showProject?: boolean;
  /** 추가 입력창 표시 (기본: canEdit) */
  quickAdd?: boolean;
  /** 진행·완료·전체 탭 숨김 (완료 안 된 것만 넘길 때) */
  hideFilter?: boolean;
}) {
  const [editing, setEditing] = useState<TodoDTO | null>(null);
  const [filter, setFilter] = useState<"all" | "open" | "done">("open");
  const shown = todos.filter((t) => (filter === "all" ? true : filter === "open" ? !t.done : t.done));

  return (
    <div className="space-y-3">
      {(quickAdd ?? canEdit) && <QuickAdd projectId={projectId} />}
      <div className={clsx("flex gap-1 text-xs", hideFilter && "hidden")}>
        {(["open", "done", "all"] as const).map((f) => (
          <button
            key={f}
            onClick={() => setFilter(f)}
            className={clsx("rounded-full px-2.5 py-1", filter === f ? "bg-slate-900 text-white" : "text-slate-500 hover:bg-slate-100")}
          >
            {f === "open" ? `진행 ${todos.filter((t) => !t.done).length}` : f === "done" ? `완료 ${todos.filter((t) => t.done).length}` : "전체"}
          </button>
        ))}
      </div>
      {shown.length === 0 ? (
        <Empty>할 일이 없습니다.</Empty>
      ) : (
        <ul className="divide-y divide-slate-100">
          {shown.map((t) => (
            <TodoRow key={t.id} todo={t} canEdit={canEdit && t.canEdit !== false} showProject={showProject} onEdit={() => setEditing(t)} />
          ))}
        </ul>
      )}
      <Modal open={!!editing} onClose={() => setEditing(null)} title="할 일 수정">
        {editing && <TodoEditForm todo={editing} events={events} onDone={() => setEditing(null)} />}
      </Modal>
    </div>
  );
}

export function TodoRow({
  todo: t,
  canEdit,
  showProject,
  onEdit,
}: {
  todo: TodoDTO;
  canEdit: boolean;
  showProject?: boolean;
  onEdit?: () => void;
}) {
  // 서버 반영 전에도 체크 상태가 바로 바뀌도록 (실패 시 되돌림)
  const [done, setDone] = useState(t.done);
  useEffect(() => setDone(t.done), [t.done]);
  const overdue = !done && t.dueDate && new Date(t.dueDate) < startOfAppDay();
  return (
    <li className="group flex items-center gap-3 py-2">
      <input
        type="checkbox"
        checked={done}
        disabled={!canEdit}
        onChange={async (e) => {
          const next = e.target.checked;
          setDone(next);
          if (!handleResult(await toggleTodo(t.id, next))) setDone(!next);
        }}
        className="size-5 shrink-0 accent-brand-600 sm:size-4"
        aria-label={`${t.title} 완료`}
      />
      <div className="min-w-0 flex-1">
        <p className={clsx("truncate text-sm", done && "text-slate-400 line-through")}>{t.title}</p>
        <div className="flex flex-wrap items-center gap-x-2 text-xs text-slate-400">
          {showProject && t.project && (
            <span className="flex items-center gap-1">
              <ColorDot color={t.project.color} className="size-2" /> {t.project.name}
            </span>
          )}
          {t.dueDate && (
            <span className={clsx(overdue && "font-medium text-red-600")}>
              {formatDate(t.dueDate)} · {dday(t.dueDate)}
            </span>
          )}
          {t.assignee && <span>@{t.assignee.name}</span>}
          {t.event && <span>↳ {t.event.title}</span>}
        </div>
      </div>
      <span className={clsx("text-xs", PRIORITY_META[t.priority].cls)}>{PRIORITY_META[t.priority].label}</span>
      {canEdit && onEdit && (
        <div className="flex transition focus-within:opacity-100 md:opacity-0 md:group-hover:opacity-100">
          <button onClick={onEdit} className="rounded p-1.5 text-slate-400 hover:bg-slate-100" aria-label="수정">
            <Pencil size={14} />
          </button>
          <button
            onClick={async () => confirm("삭제할까요?") && handleResult(await deleteTodo(t.id), "삭제했습니다.")}
            className="rounded p-1.5 text-slate-400 hover:bg-red-50 hover:text-red-600"
            aria-label="삭제"
          >
            <Trash2 size={14} />
          </button>
        </div>
      )}
    </li>
  );
}

export function QuickAdd({ projectId }: { projectId: string | null }) {
  const [title, setTitle] = useState("");
  const [due, setDue] = useState("");
  const [priority, setPriority] = useState("MEDIUM");
  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!title.trim()) return;
    const res = await createTodo({ title, dueDate: due ? fromLocalInput(due).toISOString() : null, priority, projectId });
    if (handleResult(res)) {
      setTitle("");
      setDue("");
    }
  }
  return (
    <form onSubmit={submit} className="flex flex-wrap gap-2">
      <Input value={title} onChange={(e) => setTitle(e.target.value)} placeholder="할 일 추가" className="min-w-0 flex-1 basis-full sm:basis-48" aria-label="할 일" />
      <Input type="date" value={due} onChange={(e) => setDue(e.target.value)} className="w-auto min-w-0 flex-1 sm:flex-none" aria-label="마감일" />
      <Select value={priority} onChange={(e) => setPriority(e.target.value)} className="w-auto" aria-label="우선순위">
        <option value="HIGH">높음</option>
        <option value="MEDIUM">보통</option>
        <option value="LOW">낮음</option>
      </Select>
      <Button type="submit">
        <Plus size={15} /> 추가
      </Button>
    </form>
  );
}

function TodoEditForm({ todo, events, onDone }: { todo: TodoDTO; events: EventOpt[]; onDone: () => void }) {
  const [title, setTitle] = useState(todo.title);
  const [due, setDue] = useState(todo.dueDate ? toLocalInput(todo.dueDate, true) : "");
  const [priority, setPriority] = useState<string>(todo.priority);
  const [assigneeId, setAssigneeId] = useState(todo.assigneeId ?? "");
  const [eventId, setEventId] = useState(todo.eventId ?? "");
  const [members, setMembers] = useState<{ id: string; name: string }[]>([]);
  useEffect(() => {
    if (todo.projectId) getProjectMembersForForm(todo.projectId).then(setMembers).catch(() => {});
  }, [todo.projectId]);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    const res = await updateTodo(todo.id, {
      title,
      dueDate: due ? fromLocalInput(due).toISOString() : null,
      priority,
      projectId: todo.projectId,
      assigneeId: assigneeId || null,
      eventId: eventId || null,
    });
    if (handleResult(res, "저장했습니다.")) onDone();
  }

  return (
    <form onSubmit={submit} className="space-y-4">
      <Field label="할 일">
        <Input value={title} onChange={(e) => setTitle(e.target.value)} required autoFocus />
      </Field>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="마감일">
          <Input type="date" value={due} onChange={(e) => setDue(e.target.value)} />
        </Field>
        <Field label="우선순위">
          <Select value={priority} onChange={(e) => setPriority(e.target.value)}>
            <option value="HIGH">높음</option>
            <option value="MEDIUM">보통</option>
            <option value="LOW">낮음</option>
          </Select>
        </Field>
        {todo.projectId && (
          <Field label="담당자">
            <Select value={assigneeId} onChange={(e) => setAssigneeId(e.target.value)}>
              <option value="">없음</option>
              {members.map((m) => (
                <option key={m.id} value={m.id}>{m.name}</option>
              ))}
            </Select>
          </Field>
        )}
        {events.length > 0 && (
          <Field label="연결 일정">
            <Select value={eventId} onChange={(e) => setEventId(e.target.value)}>
              <option value="">없음</option>
              {events.map((ev) => (
                <option key={ev.id} value={ev.id}>{ev.title}</option>
              ))}
            </Select>
          </Field>
        )}
      </div>
      {todo.done && <Badge className="bg-green-100 text-green-700">완료됨</Badge>}
      <div className={clsx(modalFooter, "justify-end")}>
        <Button type="button" variant="secondary" onClick={onDone}>취소</Button>
        <Button type="submit">저장</Button>
      </div>
    </form>
  );
}
