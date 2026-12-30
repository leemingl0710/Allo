"use client";

import { ChevronRight, Plane } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { cancelLeave } from "@/server/actions/leave";
import { Button, Card, Modal } from "@/components/ui";
import { handleResult } from "@/components/toast";
import { formatDateOnly } from "@/lib/dates";
import { formatDays, formatLeaveRange, LEAVE_KIND_LABEL, LEAVE_UNIT_LABEL } from "@/lib/leave";
import type { LeaveSummary } from "@/server/leave";

/** 홈 대시보드 연차 현황: 평소에는 사용 · 잔여만, 누르면 상세 창 */
export function LeaveCard({ leave, isAdmin }: { leave: LeaveSummary; isAdmin: boolean }) {
  const [open, setOpen] = useState(false);

  if (!leave.hireDate)
    return (
      <Card className="p-4 sm:p-5">
        <h2 className="mb-2 flex items-center gap-2 text-sm font-semibold">
          <Plane size={16} className="text-slate-400" /> 연차 현황
        </h2>
        <p className="text-sm text-slate-500">
          입사일이 등록되지 않아 연차가 지급되지 않았습니다.{" "}
          {leave.personal || isAdmin ? (
            <Link href={leave.personal ? "/settings#personal-leave" : "/settings#company-admin"} prefetch={false} className="text-brand-600 hover:underline">
              설정에서 입사일 입력하기
            </Link>
          ) : (
            "회사 관리자에게 입사일 등록을 요청하세요."
          )}
        </p>
      </Card>
    );

  return (
    <>
      <Card className="p-0">
        <button
          type="button"
          onClick={() => setOpen(true)}
          aria-haspopup="dialog"
          aria-expanded={open}
          aria-label={`연차 현황: 사용 ${formatDays(leave.used)}, 잔여 ${formatDays(leave.remaining)}. 자세히 보기`}
          className="group flex w-full flex-wrap items-center gap-x-4 gap-y-1 rounded-xl px-4 py-3 text-left transition-colors hover:bg-slate-50 sm:px-5"
        >
          <span className="flex items-center gap-2 text-sm font-semibold">
            <Plane size={16} className="text-slate-400" /> 연차
          </span>
          <span className="text-sm text-slate-600">
            사용 <strong className="font-semibold text-slate-900 tabular-nums">{formatDays(leave.used)}</strong>
            <span className="mx-1.5 text-slate-300">·</span>
            잔여 <strong className="font-semibold text-brand-600 tabular-nums">{formatDays(leave.remaining)}</strong>
          </span>
          <span className="ml-auto flex items-center gap-0.5 text-xs text-slate-500">
            자세히 <ChevronRight size={14} className="transition-transform group-hover:translate-x-0.5" />
          </span>
        </button>
      </Card>
      <Modal open={open} onClose={() => setOpen(false)} title="연차 현황" wide>
        <LeaveDetail leave={leave} />
      </Modal>
    </>
  );
}

function LeaveDetail({ leave }: { leave: LeaveSummary }) {
  const [busy, setBusy] = useState<string | null>(null);
  const upcoming = leave.usages.filter((u) => u.canCancel);
  const past = leave.usages.filter((u) => !u.canCancel);
  return (
    <div className="space-y-5 text-sm">
      <dl className="grid grid-cols-3 divide-x divide-slate-200 rounded-lg border border-slate-200 py-3 [&>div]:px-4">
        {[
          { label: "지급", value: leave.granted },
          { label: "사용", value: leave.used },
          { label: "잔여", value: leave.remaining, tone: "text-brand-600" },
        ].map((s) => (
          <div key={s.label}>
            <dt className="text-xs text-slate-500">{s.label}</dt>
            <dd className={`mt-0.5 text-xl font-semibold tabular-nums ${s.tone ?? ""}`} aria-label={`연차 ${s.label} ${formatDays(s.value)}`}>
              {formatDays(s.value)}
            </dd>
          </div>
        ))}
      </dl>
      <ul className="space-y-1 text-xs text-slate-500">
        {leave.expiresOn && <li>사용 기한: {formatDateOnly(leave.expiresOn)} 전까지 (먼저 소멸하는 연차 기준)</li>}
        {leave.next && (
          <li>
            다음 지급: {formatDateOnly(leave.next.grantedOn)} · {LEAVE_KIND_LABEL[leave.next.kind]} {formatDays(leave.next.days)}
          </li>
        )}
        <li>기준: {leave.policyText}</li>
      </ul>

      <Section title="사용 예정" empty="예정된 연차가 없습니다." count={upcoming.length}>
        {upcoming.map((u) => (
          <li key={u.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-1.5">
            <span className="min-w-0 flex-1">
              {formatLeaveRange(u.startDate, u.endDate)} · {LEAVE_UNIT_LABEL[u.unit]}
            </span>
            <span className="font-medium">−{formatDays(u.days)}</span>
            <Button
              size="sm"
              variant="secondary"
              disabled={busy === u.id}
              aria-label={`${formatLeaveRange(u.startDate, u.endDate)} ${LEAVE_UNIT_LABEL[u.unit]} 취소`}
              onClick={async () => {
                setBusy(u.id);
                handleResult(await cancelLeave(u.id), `연차를 취소했습니다. ${formatDays(u.days)}이 복구되었습니다.`);
                setBusy(null);
              }}
            >
              취소
            </Button>
          </li>
        ))}
      </Section>

      <Section title="사용 내역" empty="아직 사용한 연차가 없습니다." count={past.length}>
        {past.map((u) => (
          <li key={u.id} className="flex justify-between gap-3 py-1.5">
            <span>
              {formatLeaveRange(u.startDate, u.endDate)} · {LEAVE_UNIT_LABEL[u.unit]}
            </span>
            <span className="shrink-0 font-medium">−{formatDays(u.days)}</span>
          </li>
        ))}
      </Section>

      <Section title="지급 내역" empty="지금 유효한 지급분이 없습니다." count={leave.grants.length}>
        {leave.grants.map((g) => (
          <li key={g.id} className="flex justify-between gap-3 py-1.5">
            <span>
              {formatDateOnly(g.grantedOn)} · {LEAVE_KIND_LABEL[g.kind]} <span className="text-xs text-slate-400">{g.note}</span>
            </span>
            <span className="shrink-0 font-medium">+{formatDays(g.days)}</span>
          </li>
        ))}
      </Section>

      <p className="text-xs text-slate-400">
        연차는{" "}
        <Link href="/calendar" prefetch={false} className="text-brand-600 hover:underline">
          달력
        </Link>
        에서 날짜를 눌러(여러 날은 끌어서) 바로 등록할 수 있습니다.
      </p>
    </div>
  );
}

function Section({ title, count, empty, children }: { title: string; count: number; empty: string; children: React.ReactNode }) {
  return (
    <section aria-label={title}>
      <h3 className="mb-1 text-label font-semibold text-slate-900">
        {title} <span className="font-normal text-slate-400">{count}</span>
      </h3>
      {count === 0 ? <p className="text-xs text-slate-400">{empty}</p> : <ul className="divide-y divide-slate-100">{children}</ul>}
    </section>
  );
}
