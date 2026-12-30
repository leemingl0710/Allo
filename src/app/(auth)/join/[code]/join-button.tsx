"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { joinCompany, type JoinMode } from "@/server/actions/company";
import { Button } from "@/components/ui";
import { handleResult } from "@/components/toast";
import { formatDateOnly } from "@/lib/dates";

export type PersonalLeave = { hireDate: string | null; granted: string; used: string; remaining: string };

const CHOICES: { mode: JoinMode; title: string; body: string }[] = [
  {
    mode: "carry",
    title: "이어가기",
    body: "입사일과 지급 · 사용 내역을 그대로 회사로 옮깁니다. 지급 일수는 회사 연차 기준으로 다시 계산됩니다.",
  },
  {
    mode: "fresh",
    title: "새로 시작",
    body: "개인 기록은 보관하고 회사에서 처음부터 시작합니다. 입사일은 회사 관리자가 입력합니다.",
  },
];

/**
 * 회사 합류 버튼. 개인 계정으로 쓰던 연차가 있으면 이어갈지 새로 시작할지 먼저 고르게 한다.
 * companyLeaveOff: 회사가 연차 기능을 꺼 두었으면, 고른 방식이 회사가 켠 뒤에 보인다고 알려 준다.
 * (페이지를 연 뒤 다른 탭에서 연차를 등록했다면 서버가 needsChoice로 알려 준다)
 */
export function JoinButton({ code, personal, companyLeaveOff }: { code: string; personal: PersonalLeave | null; companyLeaveOff: boolean }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [asking, setAsking] = useState(!!personal);
  const [mode, setMode] = useState<JoinMode | null>(null);

  async function join(choice?: JoinMode) {
    setBusy(true);
    const res = await joinCompany(code, choice);
    setBusy(false);
    if (res.ok && res.data?.needsChoice) {
      setAsking(true);
      router.refresh();
      return;
    }
    if (handleResult(res, res.ok ? `'${res.data?.name}'에 합류했습니다.` : undefined)) router.push("/today");
  }

  if (!asking)
    return (
      <Button type="button" className="w-full" disabled={busy} onClick={() => join()}>
        이 회사에 합류
      </Button>
    );

  return (
    <div className="space-y-3">
      <div className="rounded-lg bg-slate-50 p-3 text-sm text-slate-600">
        <h3 className="font-medium text-slate-800">개인 계정으로 관리하던 연차가 있습니다</h3>
        {personal && (
          <p className="mt-1">
            {personal.hireDate ? `입사일 ${formatDateOnly(personal.hireDate)} · ` : ""}지급 {personal.granted} · 사용 {personal.used} · 잔여{" "}
            {personal.remaining}
          </p>
        )}
        {companyLeaveOff && <p className="mt-1">이 회사는 지금 연차 기능을 쓰지 않습니다. 고른 대로 기록을 정리해 두고, 회사가 연차를 켜면 그때부터 보입니다.</p>}
      </div>
      <fieldset className="space-y-2">
        <legend className="mb-1 text-sm font-medium">회사에 합류하면서 연차를</legend>
        {CHOICES.map((c) => (
          <label
            key={c.mode}
            className={`flex cursor-pointer gap-3 rounded-lg border p-3 text-sm transition-colors ${
              mode === c.mode ? "border-brand-500 bg-brand-50" : "border-slate-200 hover:bg-slate-50"
            }`}
          >
            <input
              type="radio"
              name="join-mode"
              value={c.mode}
              checked={mode === c.mode}
              onChange={() => setMode(c.mode)}
              className="mt-[3px]"
            />
            <span>
              <span className="block font-medium">{c.title}</span>
              <span className="text-slate-500">{c.body}</span>
            </span>
          </label>
        ))}
      </fieldset>
      <Button type="button" className="w-full" disabled={busy || !mode} onClick={() => mode && join(mode)}>
        이 회사에 합류
      </Button>
    </div>
  );
}
