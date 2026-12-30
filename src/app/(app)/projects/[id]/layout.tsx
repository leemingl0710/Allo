import { notFound } from "next/navigation";
import { requireUser } from "@/auth";
import { getRole } from "@/lib/authz";

/**
 * loading.tsx보다 바깥에서 볼 수 있는 프로젝트인지 먼저 확인한다.
 * 뼈대가 나가기 시작하면 상태 코드를 바꿀 수 없어, 없는 프로젝트가 404 대신 200으로 나간다.
 */
export default async function ProjectLayout({ params, children }: { params: Promise<{ id: string }>; children: React.ReactNode }) {
  const [{ id }, user] = await Promise.all([params, requireUser()]);
  if (!(await getRole(user.id, id))) notFound();
  return children;
}
