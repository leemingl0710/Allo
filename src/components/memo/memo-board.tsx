"use client";

import clsx from "clsx";
import { Pin, PinOff, Plus, Search, Trash2 } from "lucide-react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useEffect, useState } from "react";
import { createMemo, deleteMemo, getEditableMemo, toggleMemoPin, updateMemo } from "@/server/actions/memos";
import { Badge, Button, ColorDot, Empty, Field, Input, Modal, Select, Textarea, modalFooter } from "@/components/ui";
import { handleResult, toast } from "@/components/toast";
import { MEMO_KIND_META } from "@/lib/constants";
import { formatDateTime } from "@/lib/dates";
import type { ProjectOption } from "@/components/event/types";

type Kind = keyof typeof MEMO_KIND_META;
export type MemoDTO = {
  id: string;
  title: string;
  content: string;
  kind: Kind;
  pinned: boolean;
  updatedAt: string;
  projectId: string | null;
  eventId: string | null;
  canEdit: boolean;
  project: { id: string; name: string; color: string } | null;
  event: { id: string; title: string } | null;
  owner: { id: string; name: string };
};
type EventOpt = { id: string; title: string; projectId: string | null };
type MemoFields = Pick<MemoDTO, "title" | "content" | "kind" | "pinned"> & { projectId: string; eventId: string };
type MemoDraft = { memoId: string | null; sourceProjectId: string | null; fields: MemoFields; savedAt: string };
type Drafts = Record<string, MemoDraft>;

function readDrafts(key: string): Drafts {
  return JSON.parse(localStorage.getItem(key) ?? "{}") as Drafts;
}

export function MemoBoard({
  userId,
  memos,
  projects,
  events,
  fixedProjectId,
  canCreate = true,
  showFilters = true,
}: {
  userId: string;
  memos: MemoDTO[];
  projects: ProjectOption[];
  events: EventOpt[];
  fixedProjectId?: string;
  canCreate?: boolean;
  showFilters?: boolean;
}) {
  const router = useRouter();
  const path = usePathname();
  const params = useSearchParams();
  const [q, setQ] = useState(params.get("q") ?? "");
  const openId = params.get("open");
  const [editing, setEditing] = useState<MemoDTO | "new" | null>(null);
  const storageKey = `allo:memo-drafts:${userId}`;
  const [drafts, setDrafts] = useState<Drafts>({});
  const [openingDraft, setOpeningDraft] = useState(false);
  const [activeDraftKey, setActiveDraftKey] = useState<string | null>(null);

  useEffect(() => {
    function sync() {
      try {
        setDrafts(readDrafts(storageKey));
      } catch {
        setDrafts({});
      }
    }
    sync();
    function onStorage(e: StorageEvent) {
      if (e.key === storageKey || e.key === null) sync();
    }
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, [storageKey]);

  function changeDraft(key: string, draft: MemoDraft | null) {
    try {
      const next = readDrafts(storageKey);
      if (draft) next[key] = draft;
      else if (key in next) delete next[key];
      else return true;
      localStorage.setItem(storageKey, JSON.stringify(next));
      setDrafts(next);
      return true;
    } catch {
      return false;
    }
  }

  useEffect(() => {
    if (openId) {
      const m = memos.find((x) => x.id === openId);
      if (m) setEditing(m);
    }
  }, [openId, memos]);

  function setParam(key: string, value: string) {
    const p = new URLSearchParams(params);
    if (value) p.set(key, value);
    else p.delete(key);
    p.delete("open");
    router.replace(`${path}?${p}`);
  }

  const close = () => {
    setEditing(null);
    setActiveDraftKey(null);
    if (openId) setParam("open", "");
  };

  const newDraftKey = `new:${fixedProjectId ?? "general"}`;
  const editorKey = activeDraftKey ?? (editing && editing !== "new" ? `memo:${editing.id}` : newDraftKey);
  const visibleDrafts = Object.entries(drafts)
    .filter(([, draft]) => !fixedProjectId || draft.sourceProjectId === fixedProjectId)
    .sort(([, a], [, b]) => b.savedAt.localeCompare(a.savedAt));

  async function openDraft(key: string, draft: MemoDraft) {
    if (!draft.memoId) {
      if (draft.sourceProjectId && !projects.some((p) => p.id === draft.sourceProjectId && p.role !== "VIEWER")) {
        toast("이 프로젝트에서 메모를 작성할 권한이 없습니다.", "error");
        return;
      }
      setActiveDraftKey(key);
      setEditing("new");
      return;
    }
    setOpeningDraft(true);
    try {
      const result = await getEditableMemo(draft.memoId);
      if (!handleResult(result) || !result.ok || !result.data) return;
      if (fixedProjectId && result.data.projectId !== fixedProjectId) {
        toast("메모가 다른 위치로 이동했습니다. 전체 메모에서 열어 주세요.", "error");
        return;
      }
      setActiveDraftKey(key);
      setEditing(result.data);
    } catch {
      toast("메모를 열지 못했습니다. 다시 시도해 주세요.", "error");
    } finally {
      setOpeningDraft(false);
    }
  }

  const pinned = memos.filter((m) => m.pinned);
  const rest = memos.filter((m) => !m.pinned);

  return (
    <div className="space-y-4 max-sm:pb-20">
      <div className="flex flex-wrap items-center gap-2">
        <form
          className="relative min-w-0 flex-1 basis-full sm:basis-56"
          onSubmit={(e) => {
            e.preventDefault();
            setParam("q", q.trim());
          }}
        >
          <Search size={15} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
          <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="메모 키워드 검색 (Enter)" className="pl-9" aria-label="메모 검색" />
        </form>
        {showFilters && (
          <>
            <Select value={params.get("kind") ?? ""} onChange={(e) => setParam("kind", e.target.value)} className="w-[calc(33%-0.35rem)] sm:w-auto" aria-label="종류">
              <option value="">종류 전체</option>
              {Object.entries(MEMO_KIND_META).map(([k, v]) => (
                <option key={k} value={k}>{v.label}</option>
              ))}
            </Select>
            <Select value={params.get("link") ?? ""} onChange={(e) => setParam("link", e.target.value)} className="w-[calc(33%-0.35rem)] sm:w-auto" aria-label="연결">
              <option value="">연결 전체</option>
              <option value="standalone">독립 메모</option>
              <option value="linked">프로젝트/일정 연결</option>
            </Select>
            <Select value={params.get("project") ?? ""} onChange={(e) => setParam("project", e.target.value)} className="w-[calc(33%-0.35rem)] sm:w-auto" aria-label="프로젝트">
              <option value="">프로젝트</option>
              {projects.map((p) => (
                <option key={p.id} value={p.id}>{p.name}</option>
              ))}
            </Select>
          </>
        )}
        {canCreate && (
          <Button onClick={() => setEditing("new")} className="max-sm:fixed max-sm:bottom-5 max-sm:right-5 max-sm:z-30 max-sm:h-12 max-sm:rounded-full max-sm:px-5 max-sm:shadow-lg">
            <Plus size={15} /> 새 메모
          </Button>
        )}
      </div>

      {visibleDrafts.length > 0 && (
        <section aria-labelledby="memo-drafts-heading">
          <h3 id="memo-drafts-heading" className="mb-2 text-xs font-semibold text-slate-500">임시 저장</h3>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {visibleDrafts.map(([key, draft]) => (
              <div key={key} className="flex items-start gap-2 rounded-xl border border-slate-200 bg-white p-3">
                <button
                  type="button"
                  disabled={openingDraft}
                  onClick={() => void openDraft(key, draft)}
                  className="min-w-0 flex-1 rounded text-left"
                >
                  <span className="block truncate text-sm font-semibold">{draft.fields.title.trim() || "제목 없는 메모"}</span>
                  <span className="block truncate text-xs text-slate-500">{draft.fields.content}</span>
                </button>
                <button
                  type="button"
                  aria-label={`임시저장 삭제: ${draft.fields.title.trim() || "제목 없는 메모"}`}
                  className="rounded p-1 text-slate-500 hover:bg-red-50 hover:text-red-600"
                  onClick={() => {
                    if (confirm("임시저장한 내용을 삭제할까요?") && !changeDraft(key, null)) {
                      toast("임시저장을 삭제하지 못했습니다.", "error");
                    }
                  }}
                >
                  <Trash2 size={15} />
                </button>
              </div>
            ))}
          </div>
        </section>
      )}
      {memos.length === 0 && (params.get("q") || visibleDrafts.length === 0) && (
        <Empty>{params.get("q") ? "검색 결과가 없습니다." : "메모가 없습니다."}</Empty>
      )}
      {pinned.length > 0 && (
        <section>
          <h3 className="mb-2 flex items-center gap-1 text-xs font-semibold text-slate-500">
            <Pin size={12} /> 고정됨
          </h3>
          <Grid memos={pinned} onOpen={setEditing} />
        </section>
      )}
      {rest.length > 0 && (
        <section>
          {pinned.length > 0 && <h3 className="mb-2 text-xs font-semibold text-slate-500">전체</h3>}
          <Grid memos={rest} onOpen={setEditing} />
        </section>
      )}

      {editing && (
        <MemoEditor
          key={editorKey}
          memo={editing === "new" ? null : editing}
          projects={projects}
          events={events}
          fixedProjectId={fixedProjectId ?? (editing === "new" ? drafts[editorKey]?.sourceProjectId ?? undefined : undefined)}
          draft={drafts[editorKey]}
          onDraftChange={(draft) => changeDraft(editorKey, draft)}
          onDone={close}
        />
      )}
    </div>
  );
}

function Grid({ memos, onOpen }: { memos: MemoDTO[]; onOpen: (m: MemoDTO) => void }) {
  return (
    <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
      {memos.map((m) => (
        <article
          key={m.id}
          onClick={() => onOpen(m)}
          className="group cursor-pointer rounded-xl border border-slate-200 bg-white p-4 transition hover:border-slate-300 hover:shadow-sm"
        >
          <div className="mb-2 flex items-start gap-2">
            <h4 className="line-clamp-2 flex-1 text-sm font-semibold">{m.title}</h4>
            {m.canEdit && (
              <button
                onClick={async (e) => {
                  e.stopPropagation();
                  handleResult(await toggleMemoPin(m.id, !m.pinned));
                }}
                className={clsx("rounded p-1 hover:bg-slate-100", m.pinned ? "text-brand-600" : "text-slate-300 md:opacity-0 md:group-hover:opacity-100")}
                aria-label={m.pinned ? "고정 해제" : "상단 고정"}
                title={m.pinned ? "고정 해제" : "상단 고정"}
              >
                {m.pinned ? <PinOff size={14} /> : <Pin size={14} />}
              </button>
            )}
          </div>
          <p className="line-clamp-4 whitespace-pre-wrap text-sm text-slate-600">{m.content}</p>
          <div className="mt-3 flex flex-wrap items-center gap-1.5 text-xs text-slate-400">
            <Badge className={MEMO_KIND_META[m.kind].cls}>{MEMO_KIND_META[m.kind].label}</Badge>
            {m.project && (
              <span className="flex items-center gap-1">
                <ColorDot color={m.project.color} className="size-2" />
                {m.project.name}
              </span>
            )}
            {m.event && <span>↳ {m.event.title}</span>}
            <span className="ml-auto">{formatDateTime(m.updatedAt)}</span>
          </div>
        </article>
      ))}
    </div>
  );
}

/** 텍스트 안의 URL을 링크로 */
function Linkify({ text }: { text: string }) {
  const parts = text.split(/(https?:\/\/[^\s]+)/g);
  return (
    <p className="whitespace-pre-wrap break-words text-sm text-slate-700">
      {parts.map((p, i) =>
        /^https?:\/\//.test(p) ? (
          <a key={i} href={p} target="_blank" rel="noreferrer noopener" className="text-brand-600 underline">
            {p}
          </a>
        ) : (
          p
        ),
      )}
    </p>
  );
}

function MemoEditor({
  memo,
  projects,
  events,
  fixedProjectId,
  draft,
  onDraftChange,
  onDone,
}: {
  memo: MemoDTO | null;
  projects: ProjectOption[];
  events: EventOpt[];
  fixedProjectId?: string;
  draft?: MemoDraft;
  onDraftChange: (draft: MemoDraft | null) => boolean;
  onDone: () => void;
}) {
  const readOnly = memo ? !memo.canEdit : false;
  const [original] = useState<MemoFields>(() => ({
    title: memo?.title ?? "",
    content: memo?.content ?? "",
    kind: memo?.kind ?? "NOTE",
    pinned: memo?.pinned ?? false,
    projectId: memo?.projectId ?? fixedProjectId ?? "",
    eventId: memo?.eventId ?? "",
  }));
  const [initialDraft] = useState(draft);
  const [initial] = useState(initialDraft?.fields ?? original);
  const [fields, setFields] = useState(initial);
  const { title, content, kind, pinned, projectId, eventId } = fields;
  const [preview, setPreview] = useState(readOnly);
  const [busy, setBusy] = useState(false);
  const [draftError, setDraftError] = useState("");

  const eventOptions = events.filter((e) => (e.projectId ?? "") === projectId);
  const showProject = !fixedProjectId || initial.projectId !== fixedProjectId;

  function edit(patch: Partial<MemoFields>) {
    setFields((current) => ({ ...current, ...patch }));
  }

  function closeWithDraft() {
    if (busy) return;
    const changed = Object.keys(initial).some((key) => fields[key as keyof MemoFields] !== initial[key as keyof MemoFields]);
    if (!readOnly && changed) {
      const matchesOriginal = Object.keys(original).every((key) => fields[key as keyof MemoFields] === original[key as keyof MemoFields]);
      const hasContent = !!(title.trim() || content.trim());
      const next = (memo ? !matchesOriginal : hasContent) ? {
        memoId: memo?.id ?? null,
        sourceProjectId: memo ? memo.projectId : initialDraft?.sourceProjectId ?? fixedProjectId ?? null,
        fields,
        savedAt: new Date().toISOString(),
      } : null;
      if ((next || initialDraft) && !onDraftChange(next)) {
        setDraftError("임시저장하지 못했습니다. 브라우저 저장 공간을 확인하거나 저장 버튼을 눌러 주세요.");
        return;
      }
    }
    onDone();
  }

  function finish() {
    if (!onDraftChange(null)) toast("기존 임시저장을 지우지 못했습니다.", "error");
    onDone();
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (readOnly || busy) return;
    const input = { title, content, kind, pinned, projectId: projectId || null, eventId: eventId || null };
    setBusy(true);
    try {
      const res = memo ? await updateMemo(memo.id, input) : await createMemo(input);
      if (handleResult(res, "저장했습니다.")) finish();
    } finally {
      setBusy(false);
    }
  }

  async function removeMemo() {
    if (!memo || busy || !confirm("메모를 삭제할까요?")) return;
    setBusy(true);
    try {
      if (handleResult(await deleteMemo(memo.id), "삭제했습니다.")) finish();
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal open onClose={closeWithDraft} title={memo ? (readOnly ? "메모" : "메모 수정") : "새 메모"} wide>
      <form onSubmit={submit} className="space-y-4">
        {initialDraft && !readOnly && <Badge>임시 저장</Badge>}
        {draftError && <p role="alert" className="text-sm text-red-600">{draftError}</p>}
        <fieldset disabled={readOnly || busy} className="space-y-4">
          <Field label="제목">
            <Input value={title} onChange={(e) => edit({ title: e.target.value })} required maxLength={200} autoFocus />
          </Field>
          <div className={clsx("grid gap-3", showProject ? "sm:grid-cols-3" : "sm:grid-cols-2")}>
            <Field label="종류">
              <Select value={kind} onChange={(e) => edit({ kind: e.target.value as Kind })}>
                {Object.entries(MEMO_KIND_META).map(([k, v]) => (
                  <option key={k} value={k}>{v.label}</option>
                ))}
              </Select>
            </Field>
            {/* 프로젝트 안에서는 그 프로젝트에만 메모하므로 선택칸을 숨긴다 */}
            {showProject && (
              <Field label="프로젝트">
                <Select
                  value={projectId}
                  onChange={(e) => edit({ projectId: e.target.value, eventId: "" })}
                >
                  <option value="">없음 (개인)</option>
                  {projects
                    .filter((p) => p.role !== "VIEWER" || p.id === projectId)
                    .map((p) => (
                      <option key={p.id} value={p.id}>{p.name}</option>
                    ))}
                </Select>
              </Field>
            )}
            <Field label="연결 일정">
              <Select value={eventId} onChange={(e) => edit({ eventId: e.target.value })}>
                <option value="">없음</option>
                {eventOptions.map((ev) => (
                  <option key={ev.id} value={ev.id}>{ev.title}</option>
                ))}
              </Select>
            </Field>
          </div>
          <div className="space-y-1">
            <div className="flex items-center justify-between">
              <span className="text-xs font-medium text-slate-600">내용</span>
              {!readOnly && (
                <button type="button" onClick={() => setPreview((p) => !p)} className="text-xs text-brand-600">
                  {preview ? "편집" : "미리보기"}
                </button>
              )}
            </div>
            {preview ? (
              <div className="min-h-[50dvh] rounded-lg border border-slate-200 p-3">
                <Linkify text={content || "(내용 없음)"} />
              </div>
            ) : (
              <Textarea value={content} onChange={(e) => edit({ content: e.target.value })} rows={10} className="min-h-[50dvh] resize-y" placeholder="작업 노트, 회고, 참고 링크 등을 자유롭게 적으세요." />
            )}
          </div>
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" checked={pinned} onChange={(e) => edit({ pinned: e.target.checked })} className="size-4 accent-brand-600" />
            상단에 고정
          </label>
        </fieldset>
        {memo && <p className="text-xs text-slate-400">작성자 {memo.owner.name} · 수정 {formatDateTime(memo.updatedAt)}</p>}
        <div className={modalFooter}>
          {memo && !readOnly ? (
            <Button
              type="button"
              variant="ghost"
              className="text-red-600 hover:bg-red-50"
              disabled={busy}
              onClick={removeMemo}
            >
              <Trash2 size={14} /> 삭제
            </Button>
          ) : (
            <span />
          )}
          <div className="flex gap-2">
            <Button type="button" variant="secondary" disabled={busy} onClick={closeWithDraft}>닫기</Button>
            {!readOnly && <Button type="submit" disabled={busy}>저장</Button>}
          </div>
        </div>
      </form>
    </Modal>
  );
}
