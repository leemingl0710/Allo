"use client";

import clsx from "clsx";
import { WEEKDAY_LABELS, type RoutineRule } from "@/lib/recurrence";
import { Input, Select } from "@/components/ui";
import { fromLocalInput, toLocalInput } from "@/lib/dates";

export type RepeatValue = RoutineRule | null;

export function RepeatEditor({ value, onChange }: { value: RepeatValue; onChange: (v: RepeatValue) => void }) {
  const freq = value?.freq ?? "NONE";
  return (
    <div className="space-y-2">
      <div className="flex gap-2">
        <Select
          value={freq}
          aria-label="반복"
          onChange={(e) => {
            const f = e.target.value;
            if (f === "NONE") onChange(null);
            else if (f === "WEEKLY") onChange({ freq: "WEEKLY", interval: 1, weekdays: [], until: value?.until ?? null });
            else if (f === "MONTHLY") onChange({ freq: "MONTHLY", interval: 1, monthDays: [], until: value?.until ?? null });
            else onChange({ freq: "DAILY", interval: 1, until: value?.until ?? null });
          }}
        >
          <option value="NONE">반복 안 함</option>
          <option value="DAILY">매일</option>
          <option value="WEEKLY">매주</option>
          <option value="MONTHLY">매월</option>
        </Select>
        {value && (
          <div className="flex shrink-0 items-center gap-1 text-sm text-slate-500">
            <Input
              type="number"
              min={1}
              max={12}
              value={value.interval}
              onChange={(e) => onChange({ ...value, interval: Math.max(1, Number(e.target.value) || 1) })}
              className="w-16"
              aria-label="반복 간격"
            />
            {value.freq === "DAILY" ? "일마다" : value.freq === "WEEKLY" ? "주마다" : "개월마다"}
          </div>
        )}
      </div>
      {value?.freq === "WEEKLY" && (
        <div className="flex animate-fade-down gap-1">
          {WEEKDAY_LABELS.map((l, i) => {
            const on = value.weekdays.includes(i);
            return (
              <button
                type="button"
                key={l}
                onClick={() =>
                  onChange({ ...value, weekdays: on ? value.weekdays.filter((d) => d !== i) : [...value.weekdays, i].sort() })
                }
                className={clsx(
                  "size-9 rounded-lg text-label font-medium transition active:scale-90",
                  on ? "bg-brand-600 text-white" : "bg-slate-100 text-slate-600 hover:bg-slate-200",
                )}
              >
                {l}
              </button>
            );
          })}
        </div>
      )}
      {value?.freq === "MONTHLY" && (
        <div className="flex animate-fade-down flex-wrap gap-1">
          {[...Array.from({ length: 31 }, (_, i) => i + 1), -1].map((d) => {
            const on = value.monthDays.includes(d);
            return (
              <button
                type="button"
                key={d}
                onClick={() =>
                  onChange({ ...value, monthDays: on ? value.monthDays.filter((x) => x !== d) : [...value.monthDays, d] })
                }
                className={clsx(
                  "h-8 min-w-8 rounded-md px-1 text-xs font-medium tabular-nums transition active:scale-90",
                  on ? "bg-brand-600 text-white" : "bg-slate-100 text-slate-600 hover:bg-slate-200",
                )}
              >
                {d === -1 ? "말일" : d}
              </button>
            );
          })}
        </div>
      )}
      {value && (
        <label className="flex items-center gap-2 text-sm text-slate-500">
          종료일
          <Input
            type="date"
            className="w-auto"
            value={value.until ? toLocalInput(value.until, true) : ""}
            onChange={(e) =>
              onChange({
                ...value,
                until: e.target.value ? new Date(fromLocalInput(e.target.value).getTime() + 86_399_000) : null,
              })
            }
          />
          <span className="text-xs">(비우면 계속)</span>
        </label>
      )}
      {value?.freq === "WEEKLY" && value.weekdays.length === 0 && (
        <p className="text-xs text-slate-400">요일을 선택하지 않으면 시작일의 요일에 반복합니다.</p>
      )}
      {value?.freq === "MONTHLY" && value.monthDays.length === 0 && (
        <p className="text-xs text-slate-400">날짜를 선택하지 않으면 시작일의 날짜에 반복합니다.</p>
      )}
    </div>
  );
}
