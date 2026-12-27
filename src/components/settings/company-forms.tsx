"use client";

import { Trash2 } from "lucide-react";
import { useState } from "react";
import { createCompanyDay, deleteCompanyDay, setCompanyAdmin, setHireDate, updateLeavePolicy } from "@/server/actions/company";
import { Badge, Button, Field, Input, Select } from "@/components/ui";
import { handleResult } from "@/components/toast";
import { annualDays, describePolicy, type LeavePolicyInput } from "@/lib/leave";
import { formatDateOnly } from "@/lib/dates";

export const COMPANY_DAY_KIND = {
  CLOSED: { label: "휴무", cls: "bg-orange-100 text-orange-700" },
  EVENT: { label: "행사", cls: "bg-teal-100 text-teal-700" },
} as const;

type Num = "fiscalYearStartMonth" | "baseDays" | "incrementEveryYears" | "incrementDays" | "maxDays";

export function LeavePolicyForm({ policy }: { policy: LeavePolicyInput }) {
  const [p, setP] = useState(policy);
  // 숫자 칸은 입력 중 빈칸을 허용하려고 문자열로 들고 있는다
  const [nums, setNums] = useState<Record<Num, string>>({
    fiscalYearStartMonth: String(policy.fiscalYearStartMonth),
    baseDays: String(policy.baseDays),
    incrementEveryYears: String(policy.incrementEveryYears),
    incrementDays: String(policy.incrementDays),
    maxDays: String(policy.maxDays),
  });
  const [busy, setBusy] = useState(false);
  const draft: LeavePolicyInput = { ...p, ...Object.fromEntries(Object.entries(nums).map(([k, v]) => [k, Number(v) || 0])) };
  const num = (key: Num, label: string, props: { min: number; max: number; hint?: string }) => (
    <Field label={label} hint={props.hint}>
      <Input
        type="number"
        inputMode="numeric"
        min={props.min}
        max={props.max}
        value={nums[key]}
        onChange={(e) => setNums((n) => ({ ...n, [key]: e.target.value }))}
        required
      />
    </Field>
  );

  return (
    <form
      className="space-y-3"
      onSubmit={async (e) => {
        e.preventDefault();
        setBusy(true);
        handleResult(await updateLeavePolicy({ ...p, ...nums }), "연차 기준을 저장하고 구성원 연차를 다시 계산했습니다.");
        setBusy(false);
      }}
    >
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="연차 기준">
          <Select value={p.basis} onChange={(e) => setP({ ...p, basis: e.target.value as LeavePolicyInput["basis"] })}>
            <option value="HIRE_DATE">입사일 기준</option>
            <option value="FISCAL_YEAR">회계연도 기준</option>
          </Select>
        </Field>
        {p.basis === "FISCAL_YEAR" &&
          num("fiscalYearStartMonth", "회계연도 시작 월", { min: 1, max: 12, hint: "입사 첫 회계연도에는 근무 일수 비율만큼 지급합니다." })}
      </div>
      <div className="grid gap-3 sm:grid-cols-4">
        {num("baseDays", "기본 일수", { min: 1, max: 30, hint: "근속 1년에 지급" })}
        {num("incrementEveryYears", "가산 주기(년)", { min: 0, max: 10, hint: "0이면 가산 없음" })}
        {num("incrementDays", "가산 일수", { min: 0, max: 5 })}
        {num("maxDays", "최대 일수", { min: 1, max: 50 })}
      </div>
      <label className="flex items-center gap-2 text-sm text-slate-700">
        <input
          type="checkbox"
          className="accent-brand-600"
          checked={p.firstYearMonthly}
          onChange={(e) => setP({ ...p, firstYearMonthly: e.target.checked })}
        />
        입사 1년 미만은 한 달마다 1일 지급 (최대 11일)
      </label>
      <p className="rounded-lg bg-slate-50 px-3 py-2 text-xs text-slate-600" aria-live="polite">
        {describePolicy(draft)}
        <br />
        근속 1년 {annualDays(draft, 1)}일 · 3년 {annualDays(draft, 3)}일 · 5년 {annualDays(draft, 5)}일 · 10년 {annualDays(draft, 10)}일 · 21년{" "}
        {annualDays(draft, 21)}일
      </p>
      <Button type="submit" disabled={busy}>
        연차 기준 저장
      </Button>
    </form>
  );
}

type Member = { id: string; name: string; email: string; hireDate: string | null; isCompanyAdmin: boolean };

export function MemberLeaveTable({ members, meId }: { members: Member[]; meId: string }) {
  return (
    <div className="-mx-5 overflow-x-auto px-5">
      <table className="w-full min-w-[32rem] text-sm">
        <thead>
          <tr className="border-b border-slate-100 text-left text-xs text-slate-500">
            <th className="py-2 font-medium">구성원</th>
            <th className="py-2 font-medium">입사일</th>
            <th className="py-2 text-center font-medium">회사 관리자</th>
          </tr>
        </thead>
        <tbody>
          {members.map((m) => (
            <MemberRow key={m.id} member={m} isMe={m.id === meId} />
          ))}
        </tbody>
      </table>
    </div>
  );
}

function MemberRow({ member: m, isMe }: { member: Member; isMe: boolean }) {
  const [hire, setHire] = useState(m.hireDate ?? "");
  const [busy, setBusy] = useState(false);
  const changed = hire !== (m.hireDate ?? "");
  return (
    <tr className="border-b border-slate-50 last:border-0">
      <td className="py-2 pr-3">
        <p className="font-medium">
          {m.name} {isMe && <span className="text-xs font-normal text-slate-400">(나)</span>}
        </p>
        <p className="text-xs text-slate-400">{m.email}</p>
      </td>
      <td className="py-2 pr-3">
        <form
          className="flex items-center gap-1.5"
          onSubmit={async (e) => {
            e.preventDefault();
            setBusy(true);
            handleResult(await setHireDate(m.id, hire || null), hire ? `${m.name}님의 입사일을 저장했습니다.` : `${m.name}님의 입사일을 지웠습니다.`);
            setBusy(false);
          }}
        >
          <Input type="date" value={hire} onChange={(e) => setHire(e.target.value)} className="w-40" aria-label={`${m.name} 입사일`} />
          <Button type="submit" size="sm" variant="secondary" disabled={busy || !changed}>
            저장
          </Button>
        </form>
      </td>
      <td className="py-2 text-center">
        <input
          type="checkbox"
          className="accent-brand-600"
          checked={m.isCompanyAdmin}
          aria-label={`${m.name} 회사 관리자`}
          onChange={async (e) => {
            const value = e.target.checked;
            if (!value && isMe && !confirm("내 회사 관리자 권한을 해제할까요?\n해제하면 이 화면의 회사 관리 기능을 쓸 수 없습니다.")) return;
            handleResult(await setCompanyAdmin(m.id, value), value ? `${m.name}님을 회사 관리자로 지정했습니다.` : `${m.name}님의 회사 관리자를 해제했습니다.`);
          }}
        />
      </td>
    </tr>
  );
}

type Day = { id: string; title: string; kind: keyof typeof COMPANY_DAY_KIND; startDate: string; endDate: string; description: string };

export function CompanyDaysPanel({ days }: { days: Day[] }) {
  const [form, setForm] = useState({ title: "", kind: "CLOSED" as Day["kind"], startDate: "", endDate: "", description: "" });
  const [busy, setBusy] = useState(false);
  return (
    <div className="space-y-4">
      <form
        className="space-y-3 rounded-lg bg-slate-50 p-3"
        onSubmit={async (e) => {
          e.preventDefault();
          setBusy(true);
          const ok = handleResult(
            await createCompanyDay({ ...form, endDate: form.endDate || form.startDate }),
            "회사 공유일을 추가했습니다. 모든 구성원의 달력에 보입니다.",
          );
          setBusy(false);
          if (ok) setForm({ title: "", kind: form.kind, startDate: "", endDate: "", description: "" });
        }}
      >
        <div className="grid gap-3 sm:grid-cols-[1fr_7rem]">
          <Field label="공유일 이름">
            <Input value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} maxLength={100} required placeholder="예: 창립기념일" />
          </Field>
          <Field label="종류">
            <Select value={form.kind} onChange={(e) => setForm({ ...form, kind: e.target.value as Day["kind"] })}>
              <option value="CLOSED">휴무</option>
              <option value="EVENT">행사</option>
            </Select>
          </Field>
        </div>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="시작일">
            <Input type="date" value={form.startDate} onChange={(e) => setForm({ ...form, startDate: e.target.value })} required />
          </Field>
          <Field label="종료일" hint="하루짜리면 비워 두세요.">
            <Input type="date" value={form.endDate} min={form.startDate || undefined} onChange={(e) => setForm({ ...form, endDate: e.target.value })} />
          </Field>
        </div>
        <Field label="설명 (선택)">
          <Input value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} maxLength={1000} />
        </Field>
        <Button type="submit" disabled={busy}>
          공유일 추가
        </Button>
      </form>

      {days.length === 0 ? (
        <p className="text-sm text-slate-400">등록된 회사 공유일이 없습니다.</p>
      ) : (
        <ul className="divide-y divide-slate-100" aria-label="회사 공유일 목록">
          {days.map((d) => (
            <li key={d.id} className="flex items-center gap-3 py-2">
              <Badge className={COMPANY_DAY_KIND[d.kind].cls}>{COMPANY_DAY_KIND[d.kind].label}</Badge>
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-medium">{d.title}</p>
                <p className="text-xs text-slate-500">
                  {formatDateOnly(d.startDate)}
                  {d.endDate !== d.startDate && ` ~ ${formatDateOnly(d.endDate)}`}
                  {d.description && ` · ${d.description}`}
                </p>
              </div>
              <button
                type="button"
                className="rounded p-1.5 text-slate-400 hover:bg-red-50 hover:text-red-600"
                aria-label={`${d.title} 삭제`}
                onClick={async () => {
                  if (!confirm(`'${d.title}' 공유일을 삭제할까요?`)) return;
                  handleResult(await deleteCompanyDay(d.id), "공유일을 삭제했습니다.");
                }}
              >
                <Trash2 size={15} />
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
