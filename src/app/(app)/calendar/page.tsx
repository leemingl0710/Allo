import { requireUser } from "@/auth";
import { getSidebarProjects } from "@/server/queries";
import { CalendarView } from "@/components/calendar/calendar-view";

export const metadata = { title: "달력 · Allo" };

export default async function CalendarPage() {
  const user = await requireUser();
  const projects = await getSidebarProjects(user.id);
  return (
    <div className="space-y-4">
      <h1 className="text-xl font-bold">달력</h1>
      <CalendarView projects={projects} />
    </div>
  );
}
