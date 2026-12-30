"use client";

import clsx from "clsx";
import { Pencil, Plus, Trash2 } from "lucide-react";
import { unstable_rethrow } from "next/navigation";
import { memo, useEffect, useState } from "react";
import { createTodo, deleteTodo, toggleTodo, updateTodo } from "@/server/actions/todos";
import { getProjectMembersForForm } from "@/server/actions/reads";
import { Badge, Button, ColorDot, Empty, Field, Input, Modal, Select, metaText, modalFooter } from "@/components/ui";
import { handleResult, toast } from "@/components/toast";
import { MoreDone } from "@/components/project/more-done";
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
  doneTotal,
  projectId = null,
  canEdit,
  events = [],
  showProject,
  quickAdd,
  hideFilter,
  scroll,
}: {
  todos: TodoDTO[];
  /** 완료된 것을 최근 것만 넘길 때 그 전체 개수. 나머지는 '더 보기'로 본다 */
  doneTotal?: number;
  projectId?: string | null;
  canEdit: boolean;
  events?: EventOpt[];
  showProject?: boolean;
  /** 추가 입력창 표시 (기본: canEdit) */
  quickAdd?: boolean;
  /** 진행·완료·전체 탭 숨김 (완료 안 된 것만 넘길 때) */
  hideFilter?: boolean;
  /** 목록이 길어지면 카드가 끝없이 늘지 않도록 높이를 제한하고 안에서 스크롤 */
  scroll?: boolean;
}) {
  const [editing, setEditing] = useState<TodoDTO | null>(null);
  const [filter, setFilter] = useState<"all" | "open" | "done">("open");
  const doneCount = todos.filter((t) => t.done).length;
  const shown = todos.filter((t) => (filter === "all" ? true : filter === "open" ? !t.done : t.done));

  return (
    <div className="space-y-3">
      <div className={clsx("flex gap-1 text-xs", hideFilter && "hidden")}>
        {(["open", "done", "all"] as const).map((f) => (
          <button
            key={f}
            onClick={() => setFilter(f)}
            className={clsx("h-7 rounded-md px-2.5 font-medium tabular-nums transition active:scale-95", filter === f ? "bg-slate-100 text-slate-900" : "text-slate-500 hover:bg-slate-50 hover:text-slate-800")}
          >
            {f === "open" ? `진행 ${todos.filter((t) => !t.done).length}` : f === "done" ? `완료 ${doneTotal ?? doneCount}` : "전체"}
          </button>
        ))}
      </div>
      {shown.length === 0 ? (
        <Empty>할 일이 없습니다.</Empty>
      ) : (
        <ul className={clsx("stagger divide-y divide-slate-100", scroll && "max-h-96 overflow-y-auto overscroll-contain pr-1")}>
          {shown.map((t) => (
            <TodoRow key={t.id} todo={t} canEdit={canEdit && t.canEdit !== false} showProject={showProject} onEdit={setEditing} />
          ))}
        </ul>
      )}
      {doneTotal !== undefined && filter !== "open" && <MoreDone shown={doneCount} total={doneTotal} />}
      {/* 노션처럼 목록 맨 아래에서 바로 추가 */}
      {(quickAdd ?? canEdit) && <QuickAdd projectId={projectId} />}
      <Modal open={!!editing} onClose={() => setEditing(null)} title="할 일 수정">
        {editing && <TodoEditForm todo={editing} events={events} onDone={() => setEditing(null)} />}
      </Modal>
    </div>
  );
}

/** 창을 열거나 탭을 바꿀 때 다른 줄까지 다시 그리지 않는다. onEdit은 매번 같은 함수를 넘긴다 */
const TodoRow = memo(function TodoRow({
  todo: t,
  canEdit,
  showProject,
  onEdit,
}: {
  todo: TodoDTO;
  canEdit: boolean;
  showProject?: boolean;
  onEdit?: (todo: TodoDTO) => void;
}) {
  // 서버 반영 전에도 체크 상태가 바로 바뀌도록 (실패 시 되돌림)
  const [done, setDone] = useState(t.done);
  useEffect(() => setDone(t.done), [t.done]);
  const overdue = !done && t.dueDate && new Date(t.dueDate) < startOfAppDay();
  return (
    <li className="group relative flex items-center gap-3 py-2.5">
      <input
        type="checkbox"
        checked={done}
        disabled={!canEdit}
        onChange={async (e) => {
          const next = e.target.checked;
          setDone(next);
          try {
            if (!handleResult(await toggleTodo(t.id, next))) setDone(!next);
          } catch (e) {
            setDone(!next);
            unstable_rethrow(e); // 로그인이 풀려 다른 화면으로 보내는 응답은 Next에 맡긴다
            toast("저장하지 못했습니다. 잠시 후 다시 시도해 주세요.", "error");
          }
        }}
        className="size-5 sm:size-[1.125rem]"
        aria-label={`${t.title} 완료`}
      />
      <div className="min-w-0 flex-1">
        <p className={clsx("truncate text-sm transition-colors duration-300", done && "text-slate-400 line-through")}>{t.title}</p>
        <div className="flex flex-wrap items-center gap-x-2 text-xs text-slate-500 tabular-nums">
          {showProject && t.project && (
            <span className="flex max-w-full items-center gap-1">
              <ColorDot color={t.project.color} className="size-2" /> <span className={metaText}>{t.project.name}</span>
            </span>
          )}
          {t.dueDate && (
            <span className={clsx(overdue && "font-medium text-red-600")}>
              {formatDate(t.dueDate)} · {dday(t.dueDate)}
            </span>
          )}
          {t.assignee && <span className={metaText}>@{t.assignee.name}</span>}
          {t.event && <span className={metaText}>↳ {t.event.title}</span>}
        </div>
      </div>
      <span className={clsx("shrink-0 text-xs font-medium", PRIORITY_META[t.priority].cls)}>{PRIORITY_META[t.priority].label}</span>
      {canEdit && onEdit && (
        <div className="flex shrink-0 items-center bg-white transition-opacity [@media(hover:hover)]:md:absolute [@media(hover:hover)]:md:inset-y-px [@media(hover:hover)]:md:right-0 [@media(hover:hover)]:md:pl-2 [@media(hover:hover)]:md:not-group-hover:not-focus-within:pointer-events-none [@media(hover:hover)]:md:not-group-hover:not-focus-within:opacity-0">
          <button onClick={() => onEdit(t)} className="rounded-md p-1.5 text-slate-400 transition hover:bg-slate-100 hover:text-slate-700 active:scale-90" aria-label="수정">
            <Pencil size={14} />
          </button>
          <button
            onClick={async () => confirm("삭제할까요?") && handleResult(await deleteTodo(t.id), "삭제했습니다.")}
            className="rounded-md p-1.5 text-slate-400 transition hover:bg-red-50 hover:text-red-600 active:scale-90"
            aria-label="삭제"
          >
            <Trash2 size={14} />
          </button>
        </div>
      )}
    </li>
  );
});

/**
 * 목록 맨 아래의 '+ 새 작업' 줄. 누르면 그 자리에서 바로 입력하는 줄로 바뀐다.
 * Enter로 추가하고 다음 할 일을 이어서 적을 수 있게 열어 두며, Esc로 닫는다.
 * 마감일은 선택이고, 우선순위·담당자 등은 추가한 뒤 수정 버튼으로 바꾼다.
 */
export function QuickAdd({ projectId }: { projectId: string | null }) {
  const [open, setOpen] = useState(false);
  const [title, setTitle] = useState("");
  const [due, setDue] = useState("");
  const [saving, setSaving] = useState(false);

  function close() {
    setOpen(false);
    setTitle("");
    setDue("");
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    const value = title.trim();
    if (!value || saving) return;
    setSaving(true);
    try {
      const res = await createTodo({ title: value, dueDate: due ? fromLocalInput(due).toISOString() : null, priority: "MEDIUM", projectId });
      if (handleResult(res)) {
        // 저장 중에 이어서 입력한 글자는 지우지 않는다
        setTitle((cur) => (cur.trim() === value ? "" : cur));
        setDue("");
      }
    } catch {
      toast("추가하지 못했습니다. 잠시 후 다시 시도해 주세요.", "error");
    } finally {
      setSaving(false);
    }
  }

  if (!open) {
    return (
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="flex w-full items-center gap-3 rounded-md py-2 text-sm text-slate-500 transition-colors hover:bg-slate-50 hover:text-slate-800"
      >
        <Plus size={16} className="size-5 shrink-0 sm:size-[1.125rem]" /> 새 작업
      </button>
    );
  }

  return (
    <form
      onSubmit={submit}
      onKeyDown={(e) => e.key === "Escape" && close()}
      onBlur={(e) => {
        // 아무것도 적지 않고 다른 곳을 누르면 닫는다 (적은 내용은 Enter 전까지 남겨 둔다)
        if (!e.currentTarget.contains(e.relatedTarget as Node | null) && !title.trim() && !due) close();
      }}
      className="flex animate-fade-in items-center gap-3 rounded-md bg-slate-50 py-1.5 pr-1.5"
    >
      <span className="size-5 shrink-0 rounded-[0.3125rem] border-[1.5px] border-slate-300 bg-white sm:size-[1.125rem]" aria-hidden />
      <input
        autoFocus
        value={title}
        onChange={(e) => setTitle(e.target.value)}
        onKeyDown={(e) => {
          // 한글 조합 중 Enter는 글자 확정에만 쓰고 추가하지 않는다
          // (Safari는 isComposing이 이미 false라 keyCode 229로도 확인)
          if (e.key === "Enter" && (e.nativeEvent.isComposing || e.nativeEvent.keyCode === 229)) e.preventDefault();
        }}
        placeholder="할 일 이름 입력 후 Enter"
        maxLength={200}
        aria-label="새 할 일"
        className="min-w-0 flex-1 bg-transparent text-base outline-none placeholder:text-slate-400 sm:text-sm"
      />
      <input
        type="date"
        value={due}
        onChange={(e) => setDue(e.target.value)}
        aria-label="마감일 (선택)"
        title="마감일 (선택)"
        className={clsx("h-8 w-auto shrink-0 rounded border border-transparent bg-transparent px-1 text-xs hover:border-slate-200", due ? "text-slate-700" : "text-slate-400")}
      />
      {title.trim() && (
        <Button type="submit" size="sm" disabled={saving}>
          추가
        </Button>
      )}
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
      {todo.done && <Badge className="bg-green-50 text-green-700">완료됨</Badge>}
      <div className={clsx(modalFooter, "justify-end")}>
        <Button type="button" variant="secondary" onClick={onDone}>취소</Button>
        <Button type="submit">저장</Button>
      </div>
    </form>
  );
}
