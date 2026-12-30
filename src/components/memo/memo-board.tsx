"use client";

import clsx from "clsx";
import { Pin, PinOff, Plus, Search, Trash2 } from "lucide-react";
import { unstable_rethrow, usePathname, useRouter, useSearchParams } from "next/navigation";
import { memo, useEffect, useRef, useState, type KeyboardEvent } from "react";
import { createMemo, deleteMemo, getEditableMemo, getMemo, loadMoreMemos, toggleMemoPin, updateMemo } from "@/server/actions/memos";
import { MoreButton } from "@/components/more-button";
import { Badge, Button, ColorDot, Empty, Field, Input, Modal, Select, Textarea, metaText, modalFooter } from "@/components/ui";
import { handleResult, toast } from "@/components/toast";
import { useStableCallback } from "@/components/use-stable-callback";
import { MEMO_KIND_META } from "@/lib/constants";
import { formatDateTime } from "@/lib/dates";
import { MEMO_PAGE_MAX, MEMO_PAGE_SIZE, type MemoCursor, type MemoFilter } from "@/lib/memo-list";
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
/** 목록의 카드. 본문은 앞부분(preview)만 있으므로 열 때 getMemo로 전체를 읽는다 */
export type MemoListItem = Pick<MemoDTO, "id" | "title" | "kind" | "pinned" | "updatedAt" | "canEdit"> & {
  preview: string;
  project: { name: string; color: string } | null;
  event: { title: string } | null;
};
export type MemoPage = { memos: MemoListItem[]; next: MemoCursor | null };
type EventOpt = { id: string; title: string; projectId: string | null };
type MemoFields = Pick<MemoDTO, "title" | "content" | "kind" | "pinned"> & { projectId: string; eventId: string };
/** baseUpdatedAt: 초안을 만들 때 기준이 된 메모의 updatedAt. 서버 쪽이 그 뒤에 바뀌었으면 초안을 자동으로 쓰지 않는다. */
type MemoDraft = { memoId: string | null; sourceProjectId: string | null; baseUpdatedAt?: string | null; fields: MemoFields; savedAt: string };
type Drafts = Record<string, MemoDraft>;

const isStr = (v: unknown): v is string => typeof v === "string";

function isDraft(v: unknown): v is MemoDraft {
  if (!v || typeof v !== "object") return false;
  const d = v as Record<string, unknown>;
  const f = d.fields as Record<string, unknown> | null | undefined;
  return (
    (d.memoId === null || isStr(d.memoId)) &&
    (d.sourceProjectId === null || isStr(d.sourceProjectId)) &&
    (d.baseUpdatedAt == null || isStr(d.baseUpdatedAt)) &&
    isStr(d.savedAt) &&
    !!f && typeof f === "object" &&
    isStr(f.title) && isStr(f.content) && isStr(f.projectId) && isStr(f.eventId) &&
    typeof f.pinned === "boolean" && isStr(f.kind) && f.kind in MEMO_KIND_META
  );
}

/** 저장소 값이 깨져 있어도 화면이 죽지 않도록 형식이 맞는 초안만 돌려준다. */
function readDrafts(key: string): Drafts {
  let parsed: unknown;
  try {
    parsed = JSON.parse(localStorage.getItem(key) ?? "{}");
  } catch {
    return {};
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
  return Object.fromEntries(Object.entries(parsed).filter(([, d]) => isDraft(d))) as Drafts;
}

export function MemoBoard({
  userId,
  page,
  filter,
  projects,
  events,
  fixedProjectId,
  canCreate = true,
  showFilters = true,
}: {
  userId: string;
  /** 목록의 첫 페이지. 나머지는 '더 보기'로 이어 읽는다 */
  page: MemoPage;
  filter: MemoFilter;
  projects: ProjectOption[];
  events: EventOpt[];
  fixedProjectId?: string;
  canCreate?: boolean;
  showFilters?: boolean;
}) {
  const router = useRouter();
  const path = usePathname();
  const params = useSearchParams();
  const openId = params.get("open");
  const [editing, setEditing] = useState<MemoDTO | "new" | null>(null);
  const storageKey = `allo:memo-drafts:${userId}`;
  const [drafts, setDrafts] = useState<Drafts>({});
  const [openingDraft, setOpeningDraft] = useState(false);
  /** 본문을 읽는 중인 메모 */
  const [openingId, setOpeningId] = useState<string | null>(null);
  const [activeDraftKey, setActiveDraftKey] = useState<string | null>(null);
  // 편집기를 열거나 닫을 때마다 올라간다. 초안이나 메모를 불러오는 사이 다른 편집기가 열렸으면 늦게 온 응답을 버린다.
  const editorRequest = useRef(0);

  function openNew() {
    editorRequest.current++;
    setActiveDraftKey(null);
    setEditing("new");
  }

  /** 열지 못한 메모의 open을 주소에서 지운다. 남겨 두면 같은 링크를 다시 눌러도 열리지 않는다. */
  function dropOpenParam(id: string) {
    const p = new URLSearchParams(window.location.search);
    if (p.get("open") !== id) return;
    p.delete("open");
    router.replace(`${path}?${p}`);
  }

  /** 본문 전체를 읽어서 연다. 최신 updatedAt도 함께 와서 임시저장이 오래됐는지 정확히 비교한다. */
  async function openMemo(id: string) {
    const request = ++editorRequest.current;
    setOpeningId(id);
    try {
      const result = await getMemo(id);
      if (request !== editorRequest.current) return;
      if (!handleResult(result) || !result.ok || !result.data) {
        if (result.ok) toast("메모가 삭제되었거나 볼 권한이 없습니다.", "error");
        dropOpenParam(id);
        return;
      }
      setActiveDraftKey(null);
      setEditing(result.data);
    } catch {
      if (request === editorRequest.current) {
        toast("메모를 열지 못했습니다. 다시 시도해 주세요.", "error");
        dropOpenParam(id);
      }
    } finally {
      setOpeningId((cur) => (cur === id ? null : cur));
    }
  }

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
    if (openId) void openMemo(openId);
    // 주소의 open이 바뀔 때만 연다 (목록이 새로 와도 다시 열지 않는다)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [openId]);

  function setParam(key: string, value: string) {
    const p = new URLSearchParams(params);
    if (value) p.set(key, value);
    else p.delete(key);
    p.delete("open");
    router.replace(`${path}?${p}`);
  }

  const close = () => {
    editorRequest.current++;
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
      editorRequest.current++;
      setActiveDraftKey(key);
      setEditing("new");
      return;
    }
    const request = ++editorRequest.current;
    setOpeningDraft(true);
    try {
      const result = await getEditableMemo(draft.memoId);
      if (request !== editorRequest.current) return;
      if (!handleResult(result) || !result.ok) return;
      if (!result.data) {
        // 권한은 다시 생길 수 있으므로 초안을 지우지 않는다. 필요 없으면 사용자가 휴지통 버튼으로 지운다.
        toast("메모가 삭제되었거나 수정 권한이 없어 열 수 없습니다. 임시저장은 그대로 남겨 두었습니다.", "error");
        return;
      }
      if (fixedProjectId && result.data.projectId !== fixedProjectId) {
        toast("메모가 다른 위치로 이동했습니다. 전체 메모에서 열어 주세요.", "error");
        return;
      }
      setActiveDraftKey(key);
      setEditing(result.data);
    } catch {
      if (request === editorRequest.current) toast("메모를 열지 못했습니다. 다시 시도해 주세요.", "error");
    } finally {
      setOpeningDraft(false);
    }
  }

  const onOpen = useStableCallback((id: string) => void openMemo(id));

  return (
    <div className="space-y-4 max-sm:pb-20">
      <div className="flex flex-wrap items-center gap-2">
        <MemoSearch initial={params.get("q") ?? ""} onSearch={(q) => setParam("q", q)} />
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
          <Button onClick={openNew} className="max-sm:fixed max-sm:bottom-5 max-sm:right-5 max-sm:z-30 max-sm:h-12 max-sm:rounded-full max-sm:px-5 max-sm:shadow-pop">
            <Plus size={15} /> 새 메모
          </Button>
        )}
      </div>

      {visibleDrafts.length > 0 && (
        <section aria-labelledby="memo-drafts-heading">
          <h3 id="memo-drafts-heading" className="mb-2 text-xs font-medium text-slate-500">임시 저장</h3>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {visibleDrafts.map(([key, draft]) => (
              <div key={key} className="flex items-start gap-2 rounded-xl border border-dashed border-slate-300 bg-white p-3 transition-colors hover:border-slate-400">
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
                  className="rounded-md p-1 text-slate-400 transition hover:bg-red-50 hover:text-red-600 active:scale-90"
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
      {page.memos.length === 0 && (params.get("q") || visibleDrafts.length === 0) && (
        <Empty>{params.get("q") ? "검색 결과가 없습니다." : "메모가 없습니다."}</Empty>
      )}
      {/* 검색 조건이 바뀌면 펼쳐 둔 목록을 버리고 첫 페이지부터 */}
      <MemoList key={JSON.stringify(filter)} page={page} filter={filter} openingId={openingId} onOpen={onOpen} />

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

/** 검색칸. 글자를 칠 때마다 아래 카드까지 다시 그리지 않게 검색어를 여기에만 둔다 */
function MemoSearch({ initial, onSearch }: { initial: string; onSearch: (q: string) => void }) {
  const [q, setQ] = useState(initial);
  return (
    <form
      className="relative min-w-0 flex-1 basis-full sm:basis-56"
      onSubmit={(e) => {
        e.preventDefault();
        onSearch(q.trim());
      }}
    >
      <Search size={15} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
      <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="메모 키워드 검색 (Enter)" className="pl-9" aria-label="메모 검색" />
    </form>
  );
}

/** 첫 페이지(서버가 그린 것) 뒤에 '더 보기'로 읽은 메모를 이어 붙인 목록 */
function MemoList({ page, filter, openingId, onOpen }: { page: MemoPage; filter: MemoFilter; openingId: string | null; onOpen: (id: string) => void }) {
  const [more, setMore] = useState<MemoPage | null>(null);
  const [loading, setLoading] = useState(false);
  /** 첫 페이지 뒤로 펼치려는 개수 */
  const wanted = useRef(0);
  const request = useRef(0);

  /** before: 이어 붙일 앞쪽 목록. null이면 펼쳐 둔 뒤쪽 전체를 새로 읽은 것으로 바꾼다 */
  async function load(cursor: MemoCursor, take: number, before: MemoListItem[] | null) {
    const id = ++request.current;
    const fail = () => {
      wanted.current = before?.length ?? 0;
      // 새 첫 페이지와 예전 뒤쪽은 이어지지 않아 그 사이 메모가 빠질 수 있다. 뒤쪽을 접고 '더 보기'로 다시 읽게 한다
      if (!before) setMore(null);
    };
    setLoading(true);
    try {
      const result = await loadMoreMemos({ filter, cursor, take });
      if (id !== request.current) return;
      if (handleResult(result) && result.ok && result.data) setMore({ memos: [...(before ?? []), ...result.data.memos], next: result.data.next });
      else fail();
    } catch {
      if (id !== request.current) return;
      fail();
      toast("메모를 더 불러오지 못했습니다. 다시 시도해 주세요.", "error");
    } finally {
      if (id === request.current) setLoading(false);
    }
  }

  // 메모를 고치거나 지우면 서버가 첫 페이지를 새로 보낸다. 펼쳐 둔 뒤쪽도 같은 만큼 다시 읽어 맞춘다.
  useEffect(() => {
    if (wanted.current === 0) return;
    if (page.next) {
      wanted.current = Math.min(wanted.current, MEMO_PAGE_MAX);
      void load(page.next, wanted.current, null);
    } else {
      request.current++;
      wanted.current = 0;
      setMore(null);
      setLoading(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [page]);

  // 뒤쪽을 다시 읽는 동안에는 첫 페이지로 옮겨 온 메모가 두 번 보이지 않게 거른다
  const first = new Set(page.memos.map((m) => m.id));
  const memos = [...page.memos, ...(more?.memos ?? []).filter((m) => !first.has(m.id))];
  const next = more ? more.next : page.next;
  // 서버 반영 전에도 고정 상태가 바로 바뀌도록 (실패 시 되돌림). 서버 값이 같아지거나 저장이 끝난 뒤 새 목록이 오면 지운다
  const [pins, setPins] = useState<Record<string, { pinned: boolean; saved?: boolean }>>({});
  useEffect(() => {
    setPins((prev) => {
      const left = Object.entries(prev).filter(([id, p]) => !p.saved && memos.some((m) => m.id === id && m.pinned !== p.pinned));
      return left.length === Object.keys(prev).length ? prev : Object.fromEntries(left);
    });
    // memos는 page와 more에서 나온다
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [page, more]);
  const togglePin = useStableCallback(async (m: MemoListItem, pinned: boolean) => {
    setPins((prev) => ({ ...prev, [m.id]: { pinned } }));
    const settle = (saved: boolean) =>
      setPins((prev) => {
        // 그사이 다시 눌렀으면 그 값은 건드리지 않는다
        if (prev[m.id]?.pinned !== pinned) return prev;
        const next = { ...prev };
        if (saved) next[m.id] = { pinned, saved };
        else delete next[m.id];
        return next;
      });
    try {
      settle(handleResult(await toggleMemoPin(m.id, pinned)));
    } catch (e) {
      settle(false);
      unstable_rethrow(e); // 로그인이 풀려 다른 화면으로 보내는 응답은 Next에 맡긴다
      toast("저장하지 못했습니다. 잠시 후 다시 시도해 주세요.", "error");
    }
  });
  // 방금 바꾼 메모는 서버 정렬(최근 수정 순)처럼 묶음의 맨 앞에 둔다
  const shown = memos
    .map((m) => ({ memo: m, pinned: pins[m.id]?.pinned ?? m.pinned }))
    .sort((a, b) => Number(!!pins[b.memo.id]) - Number(!!pins[a.memo.id]));
  const pinned = shown.filter((m) => m.pinned).map((m) => m.memo);
  const rest = shown.filter((m) => !m.pinned).map((m) => m.memo);

  return (
    <>
      {pinned.length > 0 && (
        <section>
          <h3 className="mb-2 flex items-center gap-1 text-xs font-medium text-slate-500">
            <Pin size={12} /> 고정됨
          </h3>
          <Grid pinned memos={pinned} openingId={openingId} onOpen={onOpen} onTogglePin={togglePin} />
        </section>
      )}
      {rest.length > 0 && (
        <section>
          {pinned.length > 0 && <h3 className="mb-2 text-xs font-medium text-slate-500">전체</h3>}
          <Grid pinned={false} memos={rest} openingId={openingId} onOpen={onOpen} onTogglePin={togglePin} />
        </section>
      )}
      {next && (
        <MoreButton
          loading={loading}
          onClick={() => {
            const before = more?.memos ?? [];
            wanted.current = before.length + MEMO_PAGE_SIZE;
            void load(next, MEMO_PAGE_SIZE, before);
          }}
        />
      )}
    </>
  );
}

function Grid({
  memos,
  pinned,
  openingId,
  onOpen,
  onTogglePin,
}: {
  memos: MemoListItem[];
  /** 화면에 보이는 고정 여부. 서버에 반영되기 전이면 memo.pinned와 다를 수 있다 */
  pinned: boolean;
  openingId: string | null;
  onOpen: (id: string) => void;
  onTogglePin: (m: MemoListItem, pinned: boolean) => void;
}) {
  return (
    <div className="stagger grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
      {memos.map((m) => (
        <MemoCard key={m.id} memo={m} pinned={pinned} opening={openingId === m.id} onOpen={onOpen} onTogglePin={onTogglePin} />
      ))}
    </div>
  );
}

/** 카드 하나. 다른 카드를 열거나 고정할 때 이 카드는 다시 그리지 않는다. onOpen·onTogglePin은 매번 같은 함수를 넘긴다 */
const MemoCard = memo(function MemoCard({
  memo: m,
  pinned,
  opening,
  onOpen,
  onTogglePin,
}: {
  memo: MemoListItem;
  pinned: boolean;
  opening: boolean;
  onOpen: (id: string) => void;
  onTogglePin: (m: MemoListItem, pinned: boolean) => void;
}) {
  return (
    <article
      onClick={() => onOpen(m.id)}
      aria-busy={opening}
      className="group flex cursor-pointer flex-col rounded-xl border border-slate-200 bg-white p-4 shadow-card transition duration-200 hover:-translate-y-0.5 hover:border-slate-300 hover:shadow-raised aria-busy:cursor-wait aria-busy:opacity-60"
    >
      <div className="mb-2 flex items-start gap-2">
        <h4 className="line-clamp-2 flex-1 text-sm font-semibold wrap-anywhere">{m.title}</h4>
        {m.canEdit && (
          <button
            onClick={(e) => {
              e.stopPropagation();
              onTogglePin(m, !pinned);
            }}
            className={clsx("-mr-1 -mt-0.5 rounded-md p-1 transition hover:bg-slate-100 focus-visible:opacity-100 active:scale-90", pinned ? "text-brand-600" : "text-slate-400 md:opacity-0 md:group-hover:opacity-100")}
            aria-label={pinned ? "고정 해제" : "상단 고정"}
            title={pinned ? "고정 해제" : "상단 고정"}
          >
            {pinned ? <PinOff size={14} /> : <Pin size={14} />}
          </button>
        )}
      </div>
      <p className="line-clamp-4 whitespace-pre-wrap break-words text-sm text-slate-600">{m.preview}</p>
      <div className="mt-auto flex flex-wrap items-center gap-1.5 pt-4 text-xs text-slate-500 tabular-nums">
        <Badge className={MEMO_KIND_META[m.kind].cls}>{MEMO_KIND_META[m.kind].label}</Badge>
        {m.project && (
          <span className="flex max-w-full items-center gap-1">
            <ColorDot color={m.project.color} className="size-2" />
            <span className={metaText}>{m.project.name}</span>
          </span>
        )}
        {m.event && <span className={metaText}>↳ {m.event.title}</span>}
        <span className="ml-auto">{formatDateTime(m.updatedAt)}</span>
      </div>
    </article>
  );
});

const INDENT = "\t";

function replaceRange(el: HTMLTextAreaElement, start: number, end: number, text: string) {
  el.setSelectionRange(start, end);
  // execCommand keeps the browser undo stack (Ctrl+Z) intact; fall back where it is unsupported.
  if (!document.execCommand("insertText", false, text)) {
    el.setRangeText(text, start, end, "end");
    el.dispatchEvent(new Event("input", { bubbles: true }));
  }
}

// Tab inserts a real tab (rendered at 8 columns, so it stops at the next tab stop after any text); with a multi-line selection Tab/Shift+Tab indent or outdent each line.
function handleIndentKey(e: KeyboardEvent<HTMLTextAreaElement>) {
  if (e.key !== "Tab" || e.altKey || e.ctrlKey || e.metaKey || e.nativeEvent.isComposing) return;
  e.preventDefault();
  const el = e.currentTarget;
  const { value, selectionStart: start, selectionEnd: end } = el;

  if (!e.shiftKey && !value.slice(start, end).includes("\n")) {
    replaceRange(el, start, end, INDENT);
    return;
  }

  const lineStart = value.lastIndexOf("\n", start - 1) + 1;
  let blockEnd = end > start && value[end - 1] === "\n" ? end - 1 : end;
  // 내어쓰기는 줄 앞의 들여쓰기를 지우므로, 커서가 줄 맨 앞에 있어도 그 줄 전체를 대상으로 삼는다.
  if (e.shiftKey) {
    const lineEnd = value.indexOf("\n", blockEnd);
    blockEnd = lineEnd === -1 ? value.length : lineEnd;
  }
  const lines = value.slice(lineStart, blockEnd).split("\n");
  const next = e.shiftKey ? lines.map((l) => l.replace(/^(\t| {1,8})/, "")) : lines.map((l) => INDENT + l);
  const firstDelta = next[0].length - lines[0].length;
  const block = next.join("\n");
  if (block === value.slice(lineStart, blockEnd)) return; // 지울 들여쓰기가 없으면 빈 되돌리기 단계를 만들지 않는다.

  replaceRange(el, lineStart, blockEnd, block);
  if (start === end) {
    const caret = Math.max(lineStart, start + firstDelta);
    el.setSelectionRange(caret, caret);
  } else {
    el.setSelectionRange(lineStart, lineStart + block.length);
  }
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
  // 초안을 만든 뒤 프로젝트 권한이 바뀌었을 수 있다. 지금 쓸 수 없는 프로젝트를 골라 둔 초안은 메모의 원래 연결로 되돌린다.
  // 일정은 목록(최근 300개)에 없어도 지우지 않고, 아래 선택칸에 따로 보여 줘서 사용자가 확인하고 바꿀 수 있게 한다.
  const [initialDraft] = useState(() => {
    if (!draft) return draft;
    const f = draft.fields;
    const projectOk =
      f.projectId === "" ||
      f.projectId === original.projectId ||
      projects.some((p) => p.id === f.projectId && p.role !== "VIEWER");
    if (projectOk) return draft;
    return { ...draft, fields: { ...f, projectId: original.projectId, eventId: original.eventId } };
  });
  // 읽기 전용이면 초안을 보여 주지 않고, 초안 이후 서버 메모가 바뀌었으면 사용자가 고를 때까지 서버 내용을 보여 준다.
  const draftStale = !!memo && !!initialDraft && initialDraft.baseUpdatedAt !== memo.updatedAt;
  const [draftLoaded, setDraftLoaded] = useState(!readOnly && !!initialDraft && !draftStale);
  const [initial, setInitial] = useState(draftLoaded && initialDraft ? initialDraft.fields : original);
  const [fields, setFields] = useState(initial);
  const { title, content, kind, pinned, projectId, eventId } = fields;
  const [preview, setPreview] = useState(readOnly);
  const [busy, setBusy] = useState(false);
  const [draftError, setDraftError] = useState("");
  const tabMovesFocus = useRef(false);

  const eventOptions = events.filter((e) => (e.projectId ?? "") === projectId);
  const showProject = !fixedProjectId || initial.projectId !== fixedProjectId;
  const matchesOriginal = Object.keys(original).every((key) => fields[key as keyof MemoFields] === original[key as keyof MemoFields]);

  function edit(patch: Partial<MemoFields>) {
    setFields((current) => ({ ...current, ...patch }));
  }

  function loadDraft() {
    if (!initialDraft) return;
    setInitial(initialDraft.fields);
    setFields(initialDraft.fields);
    setDraftLoaded(true);
  }

  // Esc를 누른 다음의 Tab은 들여쓰기 대신 원래대로 다음 칸으로 이동한다(키보드만으로 창을 빠져나갈 수 있게). Esc를 한 번 더 누르면 창이 닫힌다.
  function onContentKeyDown(e: KeyboardEvent<HTMLTextAreaElement>) {
    if (e.key === "Escape" && !tabMovesFocus.current && !e.nativeEvent.isComposing) {
      tabMovesFocus.current = true;
      e.preventDefault();
      return;
    }
    const escaped = tabMovesFocus.current;
    tabMovesFocus.current = false;
    if (e.key === "Tab" && escaped) return;
    handleIndentKey(e);
  }

  function discard() {
    if (busy || !confirm("저장하지 않은 변경 사항을 버릴까요?")) return;
    if (draftLoaded && !onDraftChange(null)) {
      setDraftError("임시저장을 지우지 못했습니다. 다시 시도해 주세요.");
      return;
    }
    onDone();
  }

  function closeWithDraft() {
    if (busy) return;
    const changed = Object.keys(initial).some((key) => fields[key as keyof MemoFields] !== initial[key as keyof MemoFields]);
    if (!readOnly && changed) {
      const hasContent = !!(title.trim() || content.trim());
      const next = (memo ? !matchesOriginal : hasContent) ? {
        memoId: memo?.id ?? null,
        sourceProjectId: memo ? memo.projectId : initialDraft?.sourceProjectId ?? fixedProjectId ?? null,
        baseUpdatedAt: memo?.updatedAt ?? null,
        fields,
        savedAt: new Date().toISOString(),
      } : null;
      // 불러오지 않은 이전 초안은 사용자가 확인하기 전에는 지우거나 덮어쓰지 않는다.
      const keepsUnloadedDraft = !!initialDraft && !draftLoaded;
      if (keepsUnloadedDraft) {
        if (!next) {
          onDone();
          return;
        }
        if (!confirm("이전에 임시저장한 내용을 지금 고친 내용으로 바꿀까요?\n취소하면 창이 닫히지 않습니다. 이전 임시저장본을 불러오거나 저장할 수 있습니다.")) return;
      }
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
        {draftLoaded && <Badge>임시 저장</Badge>}
        {!readOnly && initialDraft && !draftLoaded && (
          <div role="status" className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-800">
            <span>임시저장한 뒤에 이 메모가 수정되어 최신 내용을 보여 줍니다.</span>
            <Button type="button" variant="secondary" size="sm" onClick={loadDraft}>임시저장본 불러오기</Button>
          </div>
        )}
        {draftError && <p role="alert" className="text-sm text-red-600">{draftError}</p>}
        <fieldset disabled={readOnly || busy} className="min-w-0 space-y-4">
          <Field label="제목">
            <Input value={title} onChange={(e) => edit({ title: e.target.value })} required maxLength={200} autoFocus />
          </Field>
          <div className={clsx("grid gap-4", showProject ? "sm:grid-cols-3" : "sm:grid-cols-2")}>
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
                {/* 목록에 없는 일정(오래됐거나 삭제됨)도 연결된 사실을 보여 줘야 사용자가 풀 수 있다 */}
                {eventId && !eventOptions.some((ev) => ev.id === eventId) && (
                  <option value={eventId}>{memo?.eventId === eventId && memo.event ? memo.event.title : "목록에 없는 일정"}</option>
                )}
                {eventOptions.map((ev) => (
                  <option key={ev.id} value={ev.id}>{ev.title}</option>
                ))}
              </Select>
            </Field>
          </div>
          <div className="space-y-1">
            <div className="flex items-center justify-between">
              <span className="text-label font-medium text-slate-700">내용</span>
              {!readOnly && (
                <button type="button" onClick={() => setPreview((p) => !p)} className="text-label font-medium text-brand-600 hover:underline">
                  {preview ? "편집" : "미리보기"}
                </button>
              )}
            </div>
            {preview ? (
              <div className="min-h-[50dvh] rounded-lg border border-slate-200 bg-slate-50 p-4">
                <Linkify text={content || "(내용 없음)"} />
              </div>
            ) : (
              <Textarea
                value={content}
                onChange={(e) => edit({ content: e.target.value })}
                onKeyDown={onContentKeyDown}
                onBlur={() => (tabMovesFocus.current = false)}
                rows={10}
                className="min-h-[50dvh] resize-y [tab-size:8]"
                placeholder="작업 노트, 회고, 참고 링크 등을 자유롭게 적으세요."
                aria-describedby="memo-content-keys"
              />
            )}
            {!preview && <p id="memo-content-keys" className="text-xs text-slate-400">Tab 들여쓰기 · Esc 누른 뒤 Tab으로 다음 칸 이동</p>}
          </div>
          <label className="flex cursor-pointer items-center gap-2 text-sm">
            <input type="checkbox" checked={pinned} onChange={(e) => edit({ pinned: e.target.checked })} />
            상단에 고정
          </label>
        </fieldset>
        {memo && <p className="break-words text-xs text-slate-400">작성자 {memo.owner.name} · 수정 {formatDateTime(memo.updatedAt)}</p>}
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
            {!readOnly && (!matchesOriginal || draftLoaded) && (
              <Button type="button" variant="ghost" disabled={busy} onClick={discard}>변경 취소</Button>
            )}
            <Button type="button" variant="secondary" disabled={busy} onClick={closeWithDraft}>닫기</Button>
            {!readOnly && <Button type="submit" disabled={busy}>저장</Button>}
          </div>
        </div>
      </form>
    </Modal>
  );
}
