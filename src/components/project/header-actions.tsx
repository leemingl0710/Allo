"use client";

import { Pencil, Trash2 } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { deleteProject } from "@/server/actions/projects";
import { Button } from "@/components/ui";
import { handleResult } from "@/components/toast";
import { ProjectFormModal } from "./project-form";

export function ProjectHeaderActions({
  project,
  canEditProject,
  canDelete,
}: {
  project: { id: string; name: string; description: string; color: string };
  canEditProject: boolean;
  canDelete: boolean;
}) {
  const router = useRouter();
  const [editing, setEditing] = useState(false);
  return (
    <div className="ml-auto flex gap-1 sm:gap-2">
      {canEditProject && (
        <Button variant="secondary" size="sm" onClick={() => setEditing(true)}>
          <Pencil size={14} /> 수정
        </Button>
      )}
      {canDelete && (
        <Button
          variant="ghost"
          size="sm"
          className="text-red-600 hover:bg-red-50"
          onClick={async () => {
            if (!confirm(`'${project.name}' 프로젝트를 삭제할까요?\n일정·할 일·메모가 모두 삭제되며 되돌릴 수 없습니다.`)) return;
            if (handleResult(await deleteProject(project.id), "프로젝트를 삭제했습니다.")) router.push("/today");
          }}
        >
          <Trash2 size={14} /> 삭제
        </Button>
      )}
      <ProjectFormModal open={editing} onClose={() => setEditing(false)} initial={project} />
    </div>
  );
}
