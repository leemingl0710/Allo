import { z } from "zod";
import { MEMO_KIND_META } from "@/lib/constants";

/**
 * 주소의 매개변수. 사용자가 주소를 고칠 수 있어 어떤 값이 와도 오류를 내지 않고, 쓸 수 없는 값은 없는 것으로 본다.
 * 같은 이름이 두 번 들어간 주소(?q=a&q=b)는 배열로 온다.
 */
const param = z.string().optional().catch(undefined);
/** 검색어. NUL 문자는 DB가 받지 않으므로 뺀다 */
const query = z.string().transform((v) => v.replaceAll("\0", "").trim()).catch("");

const searchParamsSchema = z.object({ q: query });
export const parseSearchParams = (sp: unknown) => searchParamsSchema.parse(sp);

export const PROJECT_TABS = ["overview", "board", "gantt", "todos", "memos", "members"] as const;
export type ProjectTab = (typeof PROJECT_TABS)[number];

const projectParamsSchema = z.object({
  // 예전 '달력' 탭 링크는 간트차트로 보낸다
  tab: z.preprocess((v) => (v === "calendar" ? "gantt" : v), z.enum(PROJECT_TABS)).catch("overview"),
  kind: z.enum(Object.keys(MEMO_KIND_META) as (keyof typeof MEMO_KIND_META)[]).optional().catch(undefined),
  q: query,
  done: param,
});
export type ProjectParams = z.infer<typeof projectParamsSchema>;
export const parseProjectParams = (sp: unknown) => projectParamsSchema.parse(sp);
