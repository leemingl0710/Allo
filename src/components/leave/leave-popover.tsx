"use client";

import clsx from "clsx";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { cancelLeave, previewLeave, registerLeave, type LeavePreview } from "@/server/actions/leave";
import { Button, Modal } from "@/components/ui";
import { handleResult } from "@/components/toast";
import { formatLeaveRange, LEAVE_UNIT_LABEL, type LeaveUnit } from "@/lib/leave";

const fmtDays = (n: number) => `${Number.isInteger(n) ? n : n.toFixed(1)}일`;

export type LeaveSelection = { start: string; end: string; x: number; y: number };

const UNITS: LeaveUnit[] = ["FULL", "AM_HALF", "PM_HALF"];

/** 달력 월 보기에서 날짜를 고르면 그 근처에 뜨는 연차 등록 팝오버 */
export function LeaveSelectPopover({
  sel,
  onClose,
  onSchedule,
  onRegistered,
}: {
  sel: LeaveSelection;
  onClose: () => void;
  /** '일정으로': 기존 일정 등록 창을 그 기간으로 연다 */
  onSchedule: () => void;
  onRegistered: () => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [unit, setUnit] = useState<LeaveUnit>("FULL");
  // 종일 · 반차 미리보기를 한 번에 받아 두고, 단위를 바꾸면 바로 보여 준다
  const [previews, setPreviews] = useState<Record<LeaveUnit, LeavePreview> | null>(null);
  const preview = previews?.[unit] ?? null;
  const [busy, setBusy] = useState(false);
  const [pos, setPos] = useState({ left: sel.x, top: sel.y });
  const single = sel.start === sel.end;

  // 고른 칸 바로 아래, 화면 밖으로 나가지 않게
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const { width, height } = el.getBoundingClientRect();
    const left = Math.max(8, Math.min(sel.x - width / 2, window.innerWidth - width - 8));
    const below = sel.y + 12;
    const top = below + height > window.innerHeight - 8 ? Math.max(8, sel.y - height - 12) : below;
    setPos({ left, top });
  }, [sel.x, sel.y, preview]);

  useEffect(() => {
    let alive = true;
    setPreviews(null);
    previewLeave({ startDate: sel.start, endDate: sel.end }).then((res) => {
      if (!alive) return;
      if (res.ok && res.data) return setPreviews(res.data);
      const failed: LeavePreview = { ok: false, days: 0, remaining: 0, error: res.ok ? "미리보기를 불러오지 못했습니다." : res.error };
      setPreviews({ FULL: failed, AM_HALF: failed, PM_HALF: failed });
    });
    return () => {
      alive = false;
    };
  }, [sel.start, sel.end]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    // 팝오버 밖을 누르면 닫는다 (달력에서 다시 고르는 동작은 달력이 새 팝오버를 연다)
    const onDown = (e: PointerEvent) => ref.current && !ref.current.contains(e.target as Node) && onClose();
    window.addEventListener("keydown", onKey);
    window.addEventListener("pointerdown", onDown, true);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("pointerdown", onDown, true);
    };
  }, [onClose]);

  useEffect(() => {
    ref.current?.focus();
  }, []);

  async function submit() {
    setBusy(true);
    const res = await registerLeave({ startDate: sel.start, endDate: sel.end, unit });
    setBusy(false);
    if (handleResult(res, res.ok ? `${LEAVE_UNIT_LABEL[unit]} ${fmtDays(res.data?.days ?? 0)}을 등록했습니다.` : undefined)) onRegistered();
  }

  return (
    <div
      ref={ref}
      role="dialog"
      aria-label="연차 등록"
      tabIndex={-1}
      style={{ left: pos.left, top: pos.top }}
      className="fixed z-50 w-[17.5rem] space-y-3 rounded-xl border border-slate-200 bg-white p-4 shadow-xl outline-none"
    >
      <div>
        <p className="text-[15px] font-bold">{formatLeaveRange(sel.start, sel.end)}</p>
        <p className="mt-0.5 min-h-5 text-[13px] text-slate-600" aria-live="polite">
          {!preview ? (
            <span className="text-slate-400">계산 중…</span>
          ) : preview.ok ? (
            <>
              {LEAVE_UNIT_LABEL[unit]} {fmtDays(preview.days)} · 등록 후 잔여 {fmtDays(preview.after)}
            </>
          ) : (
            <span className="text-red-600">{preview.error}</span>
          )}
        </p>
      </div>
      <div role="group" aria-label="사용 단위" className="grid grid-cols-3 gap-1.5">
        {UNITS.map((u) => {
          const disabled = u !== "FULL" && !single;
          return (
            <button
              key={u}
              type="button"
              aria-pressed={unit === u}
              disabled={disabled}
              title={disabled ? "반차는 하루만 고를 수 있습니다." : undefined}
              onClick={() => setUnit(u)}
              className={clsx(
                "h-9 rounded-lg border text-[13px] transition-colors disabled:cursor-not-allowed disabled:opacity-40",
                unit === u ? "border-brand-600 bg-brand-50 font-bold text-brand-700" : "border-slate-300 bg-white text-slate-700 hover:bg-slate-50",
              )}
            >
              {u === "FULL" ? "종일" : LEAVE_UNIT_LABEL[u]}
            </button>
          );
        })}
      </div>
      <div className="flex gap-2">
        <Button type="button" variant="secondary" className="h-11 flex-1 sm:h-11" onClick={onSchedule}>
          일정으로
        </Button>
        <Button type="button" className="h-11 flex-1 font-bold sm:h-11" disabled={busy || !preview?.ok} onClick={submit}>
          연차 등록
        </Button>
      </div>
    </div>
  );
}

export type LeaveDetail = { id: string; unit: LeaveUnit; days: number; startDate: string; endDate: string; canCancel: boolean };

/** 달력에서 내 연차를 누르면: 기간 · 일수, 아직 지나지 않았으면 취소 */
export function LeaveDetailDialog({ leave, onClose, onCanceled }: { leave: LeaveDetail | null; onClose: () => void; onCanceled: () => void }) {
  const [busy, setBusy] = useState(false);
  return (
    <Modal open={!!leave} onClose={onClose} title={leave ? LEAVE_UNIT_LABEL[leave.unit] : ""}>
      {leave && (
        <div className="space-y-4">
          <p className="text-sm text-slate-700">
            {formatLeaveRange(leave.startDate, leave.endDate)} · {fmtDays(leave.days)} 차감
          </p>
          {!leave.canCancel && <p className="text-xs text-slate-400">이미 지난 연차는 취소할 수 없습니다.</p>}
          <div className="flex justify-end gap-2">
            <Button type="button" variant="secondary" onClick={onClose}>
              닫기
            </Button>
            {leave.canCancel && (
              <Button
                type="button"
                variant="danger"
                disabled={busy}
                onClick={async () => {
                  setBusy(true);
                  const ok = handleResult(await cancelLeave(leave.id), `연차를 취소했습니다. ${fmtDays(leave.days)}이 복구되었습니다.`);
                  setBusy(false);
                  if (ok) onCanceled();
                }}
              >
                연차 취소
              </Button>
            )}
          </div>
        </div>
      )}
    </Modal>
  );
}
