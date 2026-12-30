"use client";

import clsx from "clsx";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { createProject, updateProject } from "@/server/actions/projects";
import { Button, Field, Input, Modal, Textarea, modalFooter } from "@/components/ui";
import { handleResult } from "@/components/toast";
import { PROJECT_COLORS } from "@/lib/constants";

type Initial = { id: string; name: string; description: string; color: string };

export function ProjectFormModal({ open, onClose, initial }: { open: boolean; onClose: () => void; initial?: Initial }) {
  return (
    <Modal open={open} onClose={onClose} title={initial ? "프로젝트 수정" : "새 프로젝트"}>
      <ProjectForm initial={initial} onDone={onClose} />
    </Modal>
  );
}

function ProjectForm({ initial, onDone }: { initial?: Initial; onDone: () => void }) {
  const router = useRouter();
  const [name, setName] = useState(initial?.name ?? "");
  const [description, setDescription] = useState(initial?.description ?? "");
  const [color, setColor] = useState(initial?.color ?? PROJECT_COLORS[0]);
  const [busy, setBusy] = useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    const input = { name, description, color };
    if (initial) {
      if (handleResult(await updateProject(initial.id, input), "저장했습니다.")) onDone();
    } else {
      const res = await createProject(input);
      if (handleResult(res, "프로젝트를 만들었습니다.") && res.ok) {
        onDone();
        router.push(`/projects/${res.data!.id}`);
      }
    }
    setBusy(false);
  }

  return (
    <form onSubmit={submit} className="space-y-4">
      <Field label="이름">
        <Input value={name} onChange={(e) => setName(e.target.value)} required maxLength={80} autoFocus />
      </Field>
      <Field label="설명">
        <Textarea value={description} onChange={(e) => setDescription(e.target.value)} rows={3} />
      </Field>
      <div className="space-y-2">
        <span className="block text-label font-medium text-slate-700">색상</span>
        <div className="flex gap-2">
          {PROJECT_COLORS.map((c) => (
            <button
              type="button"
              key={c}
              onClick={() => setColor(c)}
              aria-label={`색상 ${c}`}
              className={clsx("size-7 rounded-full ring-offset-2 transition hover:scale-110 active:scale-95", color === c && "ring-2 ring-slate-900")}
              style={{ background: c }}
            />
          ))}
        </div>
      </div>
      <div className={clsx(modalFooter, "justify-end")}>
        <Button type="button" variant="secondary" onClick={onDone}>
          취소
        </Button>
        <Button type="submit" disabled={busy}>
          {initial ? "저장" : "만들기"}
        </Button>
      </div>
    </form>
  );
}
