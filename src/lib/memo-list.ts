import type { MemoKind, Prisma } from "@prisma/client";
import { MEMO_KIND_META } from "@/lib/constants";

/** 메모 목록: 한 번에 보내는 개수 · 카드에 보여 줄 본문 앞부분 · 커서 (DB 의존 없음, 단위 테스트 대상) */
export const MEMO_PAGE_SIZE = 40;
/** 이미 펼친 목록을 새로고침할 때 한 번에 다시 읽는 최대 개수 */
export const MEMO_PAGE_MAX = 400;
export const MEMO_PREVIEW_LENGTH = 300;

/** 본문 앞부분만 남긴다. 잘랐으면 …을 붙이고, 이모지처럼 두 칸짜리 글자의 가운데는 자르지 않는다. */
export function previewText(text: string, max = MEMO_PREVIEW_LENGTH) {
  if (text.length <= max) return text;
  const last = text.charCodeAt(max - 1);
  const end = last >= 0xd800 && last <= 0xdbff ? max - 1 : max;
  return `${text.slice(0, end).trimEnd()}…`;
}

/** 마지막으로 보낸 메모의 정렬 값. 그 메모가 지워지거나 바뀌어도 이어 읽을 자리를 잃지 않게 id가 아니라 값으로 기억한다. */
export type MemoCursor = { pinned: boolean; updatedAt: string; id: string };

export type MemoFilter = { q?: string; kind?: MemoKind; projectId?: string; link?: "standalone" | "linked" };

/** 주소의 검색 조건을 읽는다. 모르는 값은 무시한다. */
export function parseMemoFilter(sp: { q?: string | string[]; kind?: string; project?: string | string[]; link?: string }): MemoFilter {
  // 같은 이름이 두 번 들어간 주소(?q=a&q=b)는 배열로 온다
  const text = (v?: string | string[]) => (typeof v === "string" && v.replaceAll("\0", "").trim()) || undefined; // NUL 문자는 DB가 받지 않는다
  return {
    q: text(sp.q),
    kind: (Object.keys(MEMO_KIND_META) as MemoKind[]).find((k) => k === sp.kind),
    projectId: text(sp.project),
    link: sp.link === "standalone" || sp.link === "linked" ? sp.link : undefined,
  };
}

/** 목록 순서: 고정 → 최근 수정. 같은 시각이면 id로 순서를 정해 페이지 사이에 빠지거나 겹치지 않게 한다. */
export const memoOrder = [{ pinned: "desc" }, { updatedAt: "desc" }, { id: "desc" }] satisfies Prisma.MemoOrderByWithRelationInput[];

/** memoOrder에서 커서 다음에 오는 메모 */
export function afterMemoCursor({ pinned, updatedAt, id }: MemoCursor): Prisma.MemoWhereInput {
  const at = new Date(updatedAt);
  return {
    OR: [
      ...(pinned ? [{ pinned: false }] : []),
      { pinned, updatedAt: { lt: at } },
      { pinned, updatedAt: at, id: { lt: id } },
    ],
  };
}

/** take보다 하나 더 읽은 결과를 나눈다. 하나 더 있으면 이어 읽을 커서를 준다. */
export function splitMemoPage<T extends { id: string; pinned: boolean; updatedAt: Date }>(rows: T[], take: number): { rows: T[]; next: MemoCursor | null } {
  const page = rows.slice(0, take);
  const last = rows.length > take ? page[page.length - 1] : undefined;
  return { rows: page, next: last ? { pinned: last.pinned, updatedAt: last.updatedAt.toISOString(), id: last.id } : null };
}
