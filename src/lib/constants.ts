export const STATUS_META = {
  TODO: { label: "시작 전", color: "#94a3b8", bg: "bg-slate-100 text-slate-700" },
  IN_PROGRESS: { label: "진행 중", color: "#3b82f6", bg: "bg-blue-100 text-blue-700" },
  QA: { label: "QA", color: "#f59e0b", bg: "bg-amber-100 text-amber-800" },
  DONE: { label: "완료", color: "#22c55e", bg: "bg-green-100 text-green-700" },
} as const;
export type Status = keyof typeof STATUS_META;
export const STATUS_ORDER: Status[] = ["TODO", "IN_PROGRESS", "QA", "DONE"];

export const PRIORITY_META = {
  HIGH: { label: "높음", cls: "text-red-600" },
  MEDIUM: { label: "보통", cls: "text-amber-600" },
  LOW: { label: "낮음", cls: "text-slate-500" },
} as const;

export const MEMO_KIND_META = {
  NOTE: { label: "메모", cls: "bg-slate-100 text-slate-700" },
  WORKLOG: { label: "작업 노트", cls: "bg-blue-100 text-blue-700" },
  RETRO: { label: "회고", cls: "bg-purple-100 text-purple-700" },
  LINK: { label: "참고 링크", cls: "bg-emerald-100 text-emerald-700" },
} as const;

export const PROJECT_COLORS = ["#6366f1", "#ec4899", "#f97316", "#14b8a6", "#0ea5e9", "#84cc16", "#a855f7", "#ef4444"];

export const REMIND_OPTIONS = [
  { value: "", label: "알림 없음" },
  { value: "0", label: "시작 시각" },
  { value: "10", label: "10분 전" },
  { value: "30", label: "30분 전" },
  { value: "60", label: "1시간 전" },
  { value: "1440", label: "하루 전" },
];
