import { z } from "zod";
import { fromLocalInput } from "@/lib/dates";
import { maxOccurrenceDays, normalizeRrule } from "@/lib/recurrence";
import { MEMO_PAGE_MAX } from "@/lib/memo-list";
import { isSignupPassword, SIGNUP_PASSWORD_MESSAGE } from "@/lib/password";

export const loginSchema = z.object({
  /** 아이디 또는 이메일 */
  login: z.string().trim().toLowerCase().min(1, "아이디 또는 이메일을 입력하세요."),
  password: z.string().min(1, "비밀번호를 입력하세요."),
  /** 계정 보호 중에 이메일로 받은 인증번호와 그 요청의 id (requestLoginCode가 돌려준 값) */
  code: z.string().trim().max(20).default(""),
  codeId: z.string().max(64).default(""),
});

/** 새로 정하는 비밀번호(가입 · 변경). 규칙은 가입 화면과 함께 쓰는 password.ts에 있다 */
export const signupPasswordSchema = z.string().refine(isSignupPassword, SIGNUP_PASSWORD_MESSAGE);

export const usernameSchema = z
  .string()
  .trim()
  .toLowerCase()
  .regex(/^[a-z0-9_]{6,20}$/, "아이디는 영문 소문자, 숫자, 밑줄(_)로 6~20자 입력하세요.");

export const emailSchema = z.string().trim().toLowerCase().email("이메일 형식이 올바르지 않습니다.");
export const codeSchema = z.string().trim().regex(/^\d{6}$/, "인증번호 6자리를 입력하세요.");

export const companyNameSchema = z.string().trim().min(1, "회사 이름을 입력하세요.").max(80, "회사 이름은 80자까지 입력할 수 있습니다.");

export const signupSchema = z
  .object({
    /** 개인: 회사 없이 / 회사: 새 회사를 만들고 관리자가 된다 */
    accountType: z.enum(["PERSONAL", "COMPANY"]).default("PERSONAL"),
    companyName: z.string().trim().max(80).optional().default(""),
    /** 초대 링크로 가입하면 그 회사 구성원이 된다 (개인으로 가입) */
    invite: z.string().trim().optional().default(""),
    username: usernameSchema,
    password: signupPasswordSchema,
    passwordConfirm: z.string(),
    name: z.string().trim().min(1, "이름을 입력하세요.").max(50),
    email: emailSchema,
    code: codeSchema,
  })
  .refine((v) => v.password === v.passwordConfirm, {
    message: "비밀번호가 일치하지 않습니다.",
    path: ["passwordConfirm"],
  })
  .refine((v) => v.accountType !== "COMPANY" || v.companyName.length > 0, { message: "회사 이름을 입력하세요.", path: ["companyName"] })
  .refine((v) => !(v.accountType === "COMPANY" && v.invite), { message: "초대 링크로 가입할 때는 새 회사를 만들 수 없습니다.", path: ["accountType"] });

export const profileSchema = z.object({
  name: z.string().trim().min(1, "이름을 입력하세요.").max(50),
  email: emailSchema,
  /** 이메일을 바꿀 때만 필요 */
  code: z.string().trim().optional(),
  currentPassword: z.string().optional(),
});

export const changePasswordSchema = z.object({
  currentPassword: z.string().min(1, "현재 비밀번호를 입력하세요."),
  newPassword: signupPasswordSchema,
});

const optionalId = z
  .string()
  .optional()
  .nullable()
  .transform((v) => (v ? v : null));

const optionalDate = z
  .string()
  .optional()
  .nullable()
  .transform((v) => (v ? new Date(v) : null))
  .refine((d) => d === null || !isNaN(d.getTime()), "날짜 형식이 올바르지 않습니다.");

export const projectSchema = z.object({
  name: z.string().trim().min(1, "프로젝트 이름을 입력하세요.").max(80),
  description: z.string().trim().max(2000).default(""),
  color: z
    .string()
    .regex(/^#[0-9a-fA-F]{6}$/)
    .default("#6366f1"),
});

export const STATUSES = ["TODO", "IN_PROGRESS", "QA", "DONE"] as const;
export const ROLES = ["OWNER", "ADMIN", "EDITOR", "VIEWER"] as const;

/** 일정 날짜 범위: 앱 시간대로 1900년 1월 1일 0시부터 2100년 말까지 (종일 일정의 끝은 다음 날 0시라 2101년 0시까지) */
const EVENT_MIN = fromLocalInput("1900-01-01");
const EVENT_MAX = fromLocalInput("2101-01-01");
/** 반복하지 않는 일정의 최대 길이 (윤일을 더한 10년) */
const MAX_EVENT_DAYS = 3653;

/** 일정 기간이 저장할 수 있는 범위인지. 문제가 있으면 안내 문구 (일정 저장과 드래그 이동이 함께 쓴다) */
export function eventPeriodIssue(e: { start: Date; end: Date; rrule: string | null }): string | null {
  if (isNaN(e.start.getTime()) || isNaN(e.end.getTime())) return "잘못된 시간입니다.";
  if (e.end < e.start) return "종료가 시작보다 빠를 수 없습니다.";
  if (e.start < EVENT_MIN || e.start >= EVENT_MAX || e.end > EVENT_MAX) return "일정 날짜는 1900~2100년 사이로 입력하세요.";
  const days = (e.end.getTime() - e.start.getTime()) / 86_400_000;
  const max = e.rrule ? maxOccurrenceDays(e.rrule) : Infinity;
  if (days > max) return `이 반복 일정 한 번의 길이는 ${max}일을 넘을 수 없습니다.`;
  if (days > MAX_EVENT_DAYS) return "일정 기간은 10년을 넘을 수 없습니다.";
  return null;
}

export const eventSchema = z
  .object({
    title: z.string().trim().min(1, "제목을 입력하세요.").max(200),
    description: z.string().trim().max(5000).default(""),
    start: z.coerce.date(),
    end: z.coerce.date(),
    allDay: z.boolean().default(false),
    status: z.enum(STATUSES).default("TODO"),
    rrule: z
      .string()
      .trim()
      .max(500, "반복 규칙이 올바르지 않습니다.")
      .optional()
      .nullable()
      .transform((v, ctx) => {
        if (!v) return null;
        try {
          return normalizeRrule(v);
        } catch {
          ctx.addIssue({ code: "custom", message: "반복 규칙이 올바르지 않습니다." });
          return z.NEVER;
        }
      }),
    remindMinutesBefore: z
      .number()
      .int()
      .min(0)
      .max(60 * 24 * 14)
      .nullable()
      .default(null),
    projectId: optionalId,
    assigneeId: optionalId,
  })
  .superRefine((e, ctx) => {
    const message = eventPeriodIssue(e);
    if (message) ctx.addIssue({ code: "custom", message, path: ["end"] });
  });

export const todoSchema = z.object({
  title: z.string().trim().min(1, "할 일을 입력하세요.").max(300),
  dueDate: optionalDate,
  priority: z.enum(["LOW", "MEDIUM", "HIGH"]).default("MEDIUM"),
  projectId: optionalId,
  eventId: optionalId,
  assigneeId: optionalId,
});

export const memoSchema = z.object({
  title: z.string().trim().min(1, "제목을 입력하세요.").max(200),
  content: z.string().max(50000).default(""),
  kind: z.enum(["NOTE", "WORKLOG", "RETRO", "LINK"]).default("NOTE"),
  pinned: z.boolean().default(false),
  projectId: optionalId,
  eventId: optionalId,
});

/** 메모 목록 '더 보기' 요청 (memo-list.ts의 MemoFilter · MemoCursor) */
export const memoPageSchema = z.object({
  filter: z.object({
    q: z.string().optional(),
    kind: z.enum(["NOTE", "WORKLOG", "RETRO", "LINK"]).optional(),
    projectId: z.string().optional(),
    link: z.enum(["standalone", "linked"]).optional(),
  }),
  cursor: z.object({ pinned: z.boolean(), updatedAt: z.iso.datetime(), id: z.string() }),
  take: z.number().int().min(1).max(MEMO_PAGE_MAX),
});

export const inviteSchema = z.object({
  email: z.string().trim().toLowerCase().email("이메일 형식이 올바르지 않습니다."),
  role: z.enum(["ADMIN", "EDITOR", "VIEWER"]).default("EDITOR"),
});

/** "YYYY-MM-DD" 날짜 (앱 시간대 기준 날짜) */
export const dateOnlySchema = z
  .string()
  .trim()
  .regex(/^\d{4}-\d{2}-\d{2}$/, "날짜 형식이 올바르지 않습니다.")
  .refine((v) => !isNaN(Date.parse(`${v}T00:00:00Z`)) && new Date(`${v}T00:00:00Z`).toISOString().startsWith(v), "날짜 형식이 올바르지 않습니다.")
  // 연도를 두 자리로 잘못 치면(0026년) 연차 지급 계산이 수천 년치를 만든다
  .refine((v) => {
    const y = Number(v.slice(0, 4));
    return y >= 1900 && y <= 2100;
  }, "연도는 1900~2100년 사이로 입력하세요.");

const days = (label: string, min: number, max: number) =>
  z.coerce
    .number({ message: `${label}을(를) 숫자로 입력하세요.` })
    .int(`${label}은(는) 정수로 입력하세요.`)
    .min(min, `${label}은(는) ${min} 이상이어야 합니다.`)
    .max(max, `${label}은(는) ${max} 이하여야 합니다.`);

export const leavePolicySchema = z
  .object({
    basis: z.enum(["HIRE_DATE", "FISCAL_YEAR"]),
    fiscalYearStartMonth: days("회계연도 시작 월", 1, 12),
    baseDays: days("기본 일수", 1, 30),
    incrementEveryYears: days("가산 주기", 0, 10),
    incrementDays: days("가산 일수", 0, 5),
    maxDays: days("최대 일수", 1, 50),
    firstYearMonthly: z.boolean(),
  })
  .refine((p) => p.maxDays >= p.baseDays, { message: "최대 일수는 기본 일수보다 작을 수 없습니다.", path: ["maxDays"] });

export const companyDaySchema = z
  .object({
    title: z.string().trim().min(1, "이름을 입력하세요.").max(100),
    kind: z.enum(["CLOSED", "EVENT"]).default("CLOSED"),
    startDate: dateOnlySchema,
    endDate: dateOnlySchema,
    description: z.string().trim().max(1000).default(""),
  })
  .refine((d) => d.endDate >= d.startDate, { message: "종료일이 시작일보다 빠를 수 없습니다.", path: ["endDate"] })
  .refine((d) => Date.parse(d.endDate) - Date.parse(d.startDate) <= 366 * 86_400_000, { message: "기간은 1년을 넘을 수 없습니다.", path: ["endDate"] });

export const leaveRequestSchema = z
  .object({
    startDate: dateOnlySchema,
    endDate: dateOnlySchema,
    unit: z.enum(["FULL", "AM_HALF", "PM_HALF"]).default("FULL"),
  })
  .refine((d) => Date.parse(d.endDate) - Date.parse(d.startDate) <= 92 * 86_400_000, { message: "연차는 한 번에 석 달까지 등록할 수 있습니다.", path: ["endDate"] });
