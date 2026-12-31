"use client";

import { Copy, Trash2 } from "lucide-react";
import { unstable_rethrow, useRouter } from "next/navigation";
import { useEffect, useOptimistic, useState, useTransition } from "react";
import {
  createCompanyDay,
  deleteCompanyDay,
  leaveCompany,
  removeMember,
  renameCompany,
  setCompanyAdmin,
  setCompanyLeaveEnabled,
  setHireDate,
  setInvite,
  setMyHireDate,
  setMyLeaveEnabled,
  updateLeavePolicy,
  updateMyLeavePolicy,
} from "@/server/actions/company";
import { Badge, Button, Field, Input, Select } from "@/components/ui";
import { handleResult, toast } from "@/components/toast";
import { annualDays, describePolicy, type LeavePolicyInput } from "@/lib/leave";
import { formatDateOnly, formatFullDate } from "@/lib/dates";

export const COMPANY_DAY_KIND = {
  CLOSED: { label: "휴무", cls: "bg-orange-50 text-orange-700" },
  EVENT: { label: "행사", cls: "bg-teal-50 text-teal-700" },
} as const;

type Num = "fiscalYearStartMonth" | "baseDays" | "incrementEveryYears" | "incrementDays" | "maxDays";

/** 연차 기능 켜기 · 끄기. personal: 개인 계정 본인 것, 아니면 회사 관리자가 정하는 회사 전체 설정 */
export function LeaveToggle({ enabled, personal = false }: { enabled: boolean; personal?: boolean }) {
  const [on, setOn] = useOptimistic(enabled);
  const [busy, startTransition] = useTransition();
  return (
    <div className="space-y-1">
      <label className="flex w-fit items-center gap-2 text-sm font-medium text-slate-700">
        <input
          type="checkbox"
          role="switch"
          className="accent-brand-600"
          checked={on}
          disabled={busy}
          onChange={(e) => {
            const value = e.target.checked;
            startTransition(async () => {
              setOn(value);
              try {
                handleResult(
                  personal ? await setMyLeaveEnabled(value) : await setCompanyLeaveEnabled(value),
                  value ? "연차 기능을 켰습니다." : "연차 기능을 껐습니다.",
                );
              } catch (e) {
                // 트랜지션 안의 오류는 화면 전체를 오류 화면으로 바꾸므로, 연결이 끊긴 경우 등은 알리고 원래 값으로 돌아간다
                unstable_rethrow(e);
                toast("저장하지 못했습니다. 잠시 뒤 다시 시도해 주세요.", "error");
              }
            });
          }}
        />
        연차 관리 사용
      </label>
      <p className="text-xs text-slate-400">
        {personal ? "끄면 홈과 달력에서 연차가 보이지 않습니다." : "모든 구성원에게 적용됩니다. 끄면 구성원의 홈과 달력에서 연차가 보이지 않습니다."} 기존 연차
        기록은 지워지지 않고, 다시 켜면 그대로 돌아옵니다.
      </p>
    </div>
  );
}

/** personal: 개인 계정의 내 연차 기준. 아니면 회사 관리자가 정하는 회사 연차 기준 */
export function LeavePolicyForm({ policy, personal = false }: { policy: LeavePolicyInput; personal?: boolean }) {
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
      className="space-y-4"
      onSubmit={async (e) => {
        e.preventDefault();
        setBusy(true);
        const input = { ...p, ...nums };
        handleResult(
          personal ? await updateMyLeavePolicy(input) : await updateLeavePolicy(input),
          personal ? "연차 기준을 저장하고 내 연차를 다시 계산했습니다." : "연차 기준을 저장하고 구성원 연차를 다시 계산했습니다.",
        );
        setBusy(false);
      }}
    >
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="연차 기준">
          <Select value={p.basis} onChange={(e) => setP({ ...p, basis: e.target.value as LeavePolicyInput["basis"] })}>
            <option value="HIRE_DATE">입사일 기준</option>
            <option value="FISCAL_YEAR">회계연도 기준</option>
          </Select>
        </Field>
        {p.basis === "FISCAL_YEAR" &&
          num("fiscalYearStartMonth", "회계연도 시작 월", { min: 1, max: 12, hint: "입사 첫 회계연도에는 근무 일수 비율만큼 지급합니다." })}
      </div>
      <div className="grid gap-4 sm:grid-cols-4">
        {num("baseDays", "기본 일수", { min: 1, max: 30, hint: "근속 1년에 지급" })}
        {num("incrementEveryYears", "가산 주기(년)", { min: 0, max: 10, hint: "0이면 가산 없음" })}
        {num("incrementDays", "가산 일수", { min: 0, max: 5 })}
        {num("maxDays", "최대 일수", { min: 1, max: 50 })}
      </div>
      <label className="flex items-center gap-2 text-sm text-slate-700">
        <input
          type="checkbox"
          checked={p.firstYearMonthly}
          onChange={(e) => setP({ ...p, firstYearMonthly: e.target.checked })}
        />
        입사 1년 미만은 한 달마다 1일 지급 (최대 11일)
      </label>
      <p className="rounded-lg bg-slate-50 px-3 py-2.5 text-xs text-slate-600 tabular-nums" aria-live="polite">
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

/** 개인 계정이 직접 입력하는 내 입사일 */
export function MyHireDateForm({ hireDate }: { hireDate: string | null }) {
  const [hire, setHire] = useState(hireDate ?? "");
  const [busy, setBusy] = useState(false);
  const changed = hire !== (hireDate ?? "");
  return (
    <form
      className="flex flex-wrap items-end gap-2"
      onSubmit={async (e) => {
        e.preventDefault();
        setBusy(true);
        handleResult(await setMyHireDate(hire || null), hire ? "입사일을 저장하고 연차를 다시 계산했습니다." : "입사일을 지웠습니다.");
        setBusy(false);
      }}
    >
      <Field label="입사일">
        <Input type="date" value={hire} onChange={(e) => setHire(e.target.value)} className="w-44" />
      </Field>
      <Button type="submit" variant="secondary" disabled={busy || !changed}>
        저장
      </Button>
    </form>
  );
}

type Member = { id: string; name: string; email: string; hireDate: string | null; isCompanyAdmin: boolean };

/** showHireDate: 연차 기능이 꺼져 있으면 입사일(연차 계산용)을 숨긴다 */
export function MemberLeaveTable({ members, meId, showHireDate }: { members: Member[]; meId: string; showHireDate: boolean }) {
  return (
    <div className="-mx-5 overflow-x-auto px-5">
      <table className="w-full min-w-[32rem] text-sm">
        <thead>
          <tr className="border-b border-slate-100 text-left text-xs text-slate-500">
            <th className="py-2 font-medium">구성원</th>
            {showHireDate && <th className="py-2 font-medium">입사일</th>}
            <th className="py-2 text-center font-medium">회사 관리자</th>
            <th className="py-2" aria-label="내보내기" />
          </tr>
        </thead>
        <tbody>
          {members.map((m) => (
            <MemberRow key={m.id} member={m} isMe={m.id === meId} showHireDate={showHireDate} />
          ))}
        </tbody>
      </table>
    </div>
  );
}

function MemberRow({ member: m, isMe, showHireDate }: { member: Member; isMe: boolean; showHireDate: boolean }) {
  const [hire, setHire] = useState(m.hireDate ?? "");
  const [busy, setBusy] = useState(false);
  const changed = hire !== (m.hireDate ?? "");
  return (
    <tr className="border-b border-slate-100 last:border-0">
      <td className="py-2 pr-3">
        <p className="font-medium">
          {m.name} {isMe && <span className="text-xs font-normal text-slate-400">(나)</span>}
        </p>
        <p className="text-xs text-slate-400">{m.email}</p>
      </td>
      {showHireDate && (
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
      )}
      <td className="py-2 text-center">
        <input
          type="checkbox"
          checked={m.isCompanyAdmin}
          aria-label={`${m.name} 회사 관리자`}
          onChange={async (e) => {
            const value = e.target.checked;
            if (!value && isMe && !confirm("내 회사 관리자 권한을 해제할까요?\n해제하면 이 화면의 회사 관리 기능을 쓸 수 없습니다.")) return;
            handleResult(await setCompanyAdmin(m.id, value), value ? `${m.name}님을 회사 관리자로 지정했습니다.` : `${m.name}님의 회사 관리자를 해제했습니다.`);
          }}
        />
      </td>
      <td className="py-2 pl-2 text-right">
        {!isMe && (
          <Button
            type="button"
            size="sm"
            variant="ghost"
            className="text-red-600 hover:bg-red-50"
            aria-label={`${m.name} 내보내기`}
            onClick={async () => {
              if (!confirm(`${m.name}님을 회사에서 내보낼까요?\n입사일과 관리자 지정이 지워지고, 연차 내역은 회사 기록으로 남습니다. 초대 링크가 켜져 있으면 함께 꺼집니다.`)) return;
              handleResult(await removeMember(m.id), `${m.name}님을 회사에서 내보냈습니다.`);
            }}
          >
            내보내기
          </Button>
        )}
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
        className="space-y-4 rounded-lg border border-slate-200 bg-slate-50 p-4"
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
        <div className="grid gap-4 sm:grid-cols-[1fr_7rem]">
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
        <div className="grid gap-4 sm:grid-cols-2">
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
                className="rounded-md p-1.5 text-slate-400 transition hover:bg-red-50 hover:text-red-600 active:scale-90"
                aria-label={`${d.title} 삭제`}
                onClick={async () => {
                  if (!confirm(`'${d.title}' 공유일을 삭제할까요?`)) return;
                  const res = await deleteCompanyDay(d.id);
                  if (!handleResult(res, "공유일을 삭제했습니다.") || !res.ok) return;
                  if (res.data?.overdrawnUnknown)
                    toast(
                      "휴무일이 없어져 연차 차감이 늘었지만, 잔여를 넘은 구성원이 있는지 확인하지 못했습니다. 구성원에게 각자 잔여 연차를 확인해 달라고 알려 주세요.",
                      "error",
                    );
                  const over = res.data?.overdrawn ?? [];
                  if (over.length)
                    toast(
                      `휴무일이 없어져 연차 차감이 늘어, 잔여를 넘은 구성원이 있습니다: ${over.map((o) => `${o.name}(${o.remaining}일)`).join(", ")}`,
                      "error",
                    );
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

export function CompanyNameForm({ name }: { name: string }) {
  const [value, setValue] = useState(name);
  const [busy, setBusy] = useState(false);
  return (
    <form
      className="flex flex-wrap items-end gap-2"
      onSubmit={async (e) => {
        e.preventDefault();
        setBusy(true);
        handleResult(await renameCompany(value), "회사 이름을 바꿨습니다.");
        setBusy(false);
      }}
    >
      <div className="min-w-0 flex-1">
        <Field label="회사 이름">
          <Input value={value} onChange={(e) => setValue(e.target.value)} maxLength={80} required />
        </Field>
      </div>
      <Button type="submit" variant="secondary" disabled={busy || value.trim() === name}>
        이름 저장
      </Button>
    </form>
  );
}

/** 초대 링크: 만들기 / 다시 만들기(예전 링크 무효) / 끄기. expired: 기한이 지나 더 이상 쓸 수 없는 링크 */
export function InvitePanel({ inviteCode, expiresAt, expired }: { inviteCode: string | null; expiresAt: string | null; expired: boolean }) {
  const [origin, setOrigin] = useState("");
  const [busy, setBusy] = useState(false);
  useEffect(() => setOrigin(window.location.origin), []);
  const link = inviteCode ? `${origin}/join/${inviteCode}` : "";

  async function change(enabled: boolean, message: string) {
    setBusy(true);
    handleResult(await setInvite(enabled), message);
    setBusy(false);
  }

  return (
    <div className="space-y-2">
      <p className="text-label font-medium text-slate-700">초대 링크</p>
      {inviteCode && !expired ? (
        <>
          <div className="flex gap-2">
            <Input readOnly value={link} aria-label="초대 링크 주소" onFocus={(e) => e.currentTarget.select()} className="min-w-0 flex-1 font-mono text-xs sm:text-xs" />
            <Button
              type="button"
              variant="secondary"
              aria-label="초대 링크 복사"
              onClick={async () => {
                try {
                  await navigator.clipboard.writeText(link);
                  toast("초대 링크를 복사했습니다.");
                } catch {
                  toast("복사하지 못했습니다. 주소를 직접 선택해 복사하세요.", "error");
                }
              }}
            >
              <Copy size={14} /> 복사
            </Button>
          </div>
          <p className="text-xs text-slate-400">이 링크를 받은 사람은 가입하거나 로그인해 이 회사에 합류할 수 있습니다. 한 사람은 한 회사에만 속합니다.</p>
          {expiresAt && <p className="text-xs text-slate-400">{formatFullDate(expiresAt)}까지 쓸 수 있습니다. 구성원을 내보내면 링크가 꺼집니다.</p>}
          <div className="flex flex-wrap gap-2">
            <Button type="button" size="sm" variant="secondary" disabled={busy} onClick={() => change(true, "새 초대 링크를 만들었습니다. 예전 링크는 더 이상 쓸 수 없습니다.")}>
              다시 만들기
            </Button>
            <Button type="button" size="sm" variant="ghost" disabled={busy} onClick={() => change(false, "초대 링크를 껐습니다.")}>
              초대 끄기
            </Button>
          </div>
        </>
      ) : (
        <div className="flex flex-wrap items-center gap-2">
          <p className="text-sm text-slate-500">{inviteCode ? "초대 링크가 만료되었습니다." : "초대 링크가 꺼져 있습니다."}</p>
          <Button type="button" size="sm" disabled={busy} onClick={() => change(true, "초대 링크를 만들었습니다.")}>
            초대 링크 만들기
          </Button>
        </div>
      )}
    </div>
  );
}

export function LeaveCompanyButton({ companyName }: { companyName: string }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  return (
    <Button
      type="button"
      size="sm"
      variant="secondary"
      disabled={busy}
      onClick={async () => {
        if (!confirm(`'${companyName}'에서 나갈까요?\n입사일이 지워지고 개인 계정으로 돌아갑니다. 회사 연차 내역은 회사 기록으로 남습니다.`)) return;
        setBusy(true);
        const ok = handleResult(await leaveCompany(), "회사에서 나왔습니다.");
        setBusy(false);
        if (ok) router.refresh();
      }}
    >
      회사 나가기
    </Button>
  );
}
