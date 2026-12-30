import "server-only";
import { revalidatePath } from "next/cache";

/**
 * 액션 뒤 화면 갱신. 레이아웃 값(프로젝트 목록 · 안 읽은 알림 수 · 내 이름)이 바뀌는 액션만 revalidatePath("/", "layout")를 쓰고,
 * 나머지는 그 내용이 보이는 화면만 지정한다.
 * Next 15는 어느 경로를 지정하든 지금 보는 화면을 레이아웃까지 다시 계산해 액션 응답에 싣고, 브라우저가 받아 둔 화면을 모두 비운다.
 * 그래서 화면이 스스로 다시 불러오는 경우(달력)에는 refresh: false로 아예 부르지 않는다.
 */
export type RefreshOption = { refresh?: boolean };

const revalidateAll = (paths: string[]) => new Set(paths).forEach((p) => revalidatePath(p));
const projectPaths = (ids: (string | null)[]) => ids.filter((id) => id !== null).map((id) => `/projects/${id}`);

/** 일정을 바꾼 뒤. 프로젝트를 옮겼으면 옛 프로젝트와 새 프로젝트를 모두 넘긴다 */
export function revalidateEvents(projectIds: (string | null)[], { refresh = true }: RefreshOption = {}) {
  // 메모 화면에는 연결할 일정 목록과 연결된 일정 이름이 있다
  if (refresh) revalidateAll(["/today", "/calendar", "/routines", "/memos", "/search", ...projectPaths(projectIds)]);
}

/** 할 일을 바꾼 뒤 */
export function revalidateTodos(projectIds: (string | null)[]) {
  revalidateAll(["/today", "/search", ...projectPaths(projectIds)]);
}

/** 메모를 바꾼 뒤 */
export function revalidateMemos(projectIds: (string | null)[]) {
  revalidateAll(["/memos", "/search", ...projectPaths(projectIds)]);
}

/** 연차 · 연차 기준 · 회사 설정을 바꾼 뒤 */
export function revalidateLeave({ refresh = true }: RefreshOption = {}) {
  if (refresh) revalidateAll(["/today", "/calendar", "/settings"]);
}
