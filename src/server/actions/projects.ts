"use server";

import { revalidatePath } from "next/cache";
import { requireUser } from "@/auth";
import { db } from "@/lib/db";
import { requireProject } from "@/lib/authz";
import { projectSchema } from "@/lib/validators";
import { run } from "../action-utils";

export async function createProject(input: unknown) {
  return run(async () => {
    const user = await requireUser();
    const data = projectSchema.parse(input);
    const p = await db.project.create({
      data: { ...data, ownerId: user.id, members: { create: { userId: user.id, role: "OWNER" } } },
    });
    revalidatePath("/", "layout");
    return { id: p.id };
  });
}

export async function updateProject(id: string, input: unknown) {
  return run(async () => {
    const user = await requireUser();
    await requireProject(user.id, id, "editProject");
    await db.project.update({ where: { id }, data: projectSchema.parse(input) });
    revalidatePath("/", "layout");
  });
}

export async function deleteProject(id: string) {
  return run(async () => {
    const user = await requireUser();
    await requireProject(user.id, id, "deleteProject");
    await db.project.delete({ where: { id } });
    revalidatePath("/", "layout");
  });
}
