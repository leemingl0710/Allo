import { requireUser } from "@/auth";
import { getSidebarProjects } from "@/server/queries";
import { getLeaveEnabled } from "@/server/leave";
import { PageHeader } from "@/components/ui";
import { CalendarView } from "@/components/calendar/calendar-view";

export const metadata = { title: "달력 · Allo" };

export default async function CalendarPage({ searchParams }: { searchParams: Promise<{ project?: string }> }) {
  const [user, sp] = await Promise.all([requireUser(), searchParams]);
  const [projects, leave] = await Promise.all([getSidebarProjects(user.id), getLeaveEnabled(user.id)]);
  return (
    <div className="space-y-5">
      <PageHeader title="달력" />
      <CalendarView projects={projects} focusProjectId={sp.project} company={!!user.companyId} leave={leave} />
    </div>
  );
}
