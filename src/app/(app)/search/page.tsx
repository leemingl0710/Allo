import clsx from "clsx";
import Link from "next/link";
import { requireUser } from "@/auth";
import { searchAll } from "@/server/search";
import { Badge, Card, ColorDot, PageHeader } from "@/components/ui";
import { MEMO_KIND_META, STATUS_META } from "@/lib/constants";
import { formatDate, formatDateTime } from "@/lib/dates";
import { parseSearchParams } from "@/lib/search-params";

export const metadata = { title: "검색 · Allo" };

function Highlight({ text, q }: { text: string; q: string }) {
  if (!q) return <>{text}</>;
  const i = text.toLowerCase().indexOf(q.toLowerCase());
  if (i < 0) return <>{text}</>;
  return (
    <>
      {text.slice(0, i)}
      <mark className="rounded-sm bg-brand-100 px-0.5 text-brand-800">{text.slice(i, i + q.length)}</mark>
      {text.slice(i + q.length)}
    </>
  );
}

/** 긴 본문에서 검색어 주변만 보여준다 */
function snippet(text: string, q: string, len = 80) {
  const i = text.toLowerCase().indexOf(q.toLowerCase());
  if (i < 0) return text.slice(0, len);
  const s = Math.max(0, i - 30);
  return (s > 0 ? "…" : "") + text.slice(s, s + len) + (s + len < text.length ? "…" : "");
}

export default async function SearchPage({ searchParams }: { searchParams: Promise<unknown> }) {
  const { q } = parseSearchParams(await searchParams);
  const user = await requireUser();
  const r = await searchAll(user.id, q);
  const total = r.projects.length + r.events.length + r.todos.length + r.memos.length;

  return (
    <div className="stagger space-y-4">
      <PageHeader title={q ? `'${q}' 검색 결과 ${total}건` : "검색어를 입력하세요"} />
      {q && total === 0 && <p className="text-sm text-slate-500">일치하는 프로젝트, 일정, 할 일, 메모가 없습니다.</p>}

      {r.projects.length > 0 && (
        <Group title="프로젝트" count={r.projects.length}>
          {r.projects.map((p) => (
            <Row key={p.id} href={`/projects/${p.id}`}>
              <ColorDot color={p.color} />
              <span className="font-medium max-sm:wrap-anywhere"><Highlight text={p.name} q={q} /></span>
              {p.description && <span className="order-last w-full truncate text-xs text-slate-400 sm:order-none sm:w-auto sm:text-sm"><Highlight text={snippet(p.description, q)} q={q} /></span>}
            </Row>
          ))}
        </Group>
      )}
      {r.events.length > 0 && (
        <Group title="일정" count={r.events.length}>
          {r.events.map((e) => (
            <Row key={e.id} href={e.projectId ? `/projects/${e.projectId}?tab=board` : "/calendar"}>
              <Badge className={STATUS_META[e.status].bg}>{STATUS_META[e.status].label}</Badge>
              <span className="font-medium max-sm:wrap-anywhere"><Highlight text={e.title} q={q} /></span>
              <span className="whitespace-nowrap text-xs text-slate-400">{formatDateTime(e.start)}</span>
              <ProjectTag project={e.project} />
            </Row>
          ))}
        </Group>
      )}
      {r.todos.length > 0 && (
        <Group title="할 일" count={r.todos.length}>
          {r.todos.map((t) => (
            <Row key={t.id} href={t.projectId ? `/projects/${t.projectId}?tab=todos` : "/today"}>
              <span className={clsx("max-sm:wrap-anywhere", t.done ? "text-slate-400 line-through" : "font-medium")}><Highlight text={t.title} q={q} /></span>
              {t.dueDate && <span className="text-xs text-slate-400">마감 {formatDate(t.dueDate)}</span>}
              <ProjectTag project={t.project} />
            </Row>
          ))}
        </Group>
      )}
      {r.memos.length > 0 && (
        <Group title="메모" count={r.memos.length}>
          {r.memos.map((m) => (
            <Row key={m.id} href={`/memos?open=${m.id}`}>
              <Badge className={MEMO_KIND_META[m.kind].cls}>{MEMO_KIND_META[m.kind].label}</Badge>
              <span className="min-w-0 font-medium max-sm:wrap-anywhere sm:shrink-0"><Highlight text={m.title} q={q} /></span>
              <span className="order-last w-full truncate text-xs text-slate-400 sm:order-none sm:w-auto sm:text-sm"><Highlight text={snippet(m.content, q)} q={q} /></span>
              <ProjectTag project={m.project} />
            </Row>
          ))}
        </Group>
      )}
    </div>
  );
}

function ProjectTag({ project }: { project: { name: string; color: string } | null }) {
  return (
    <span className="ml-auto flex shrink-0 items-center gap-1 whitespace-nowrap text-xs text-slate-400 max-sm:max-w-full">
      {project ? (
        <>
          <ColorDot color={project.color} className="size-2" /> <span className="max-sm:truncate">{project.name}</span>
        </>
      ) : (
        "개인"
      )}
    </span>
  );
}

function Group({ title, count, children }: { title: string; count: number; children: React.ReactNode }) {
  return (
    <Card className="overflow-hidden">
      <h2 className="border-b border-slate-100 px-4 py-3 text-sm font-semibold sm:px-5">
        {title} <span className="ml-0.5 text-xs font-normal text-slate-400 tabular-nums">{count}</span>
      </h2>
      <ul className="divide-y divide-slate-100">{children}</ul>
    </Card>
  );
}

function Row({ href, children }: { href: string; children: React.ReactNode }) {
  return (
    <li>
      <Link href={href} prefetch={false} className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 px-4 py-3 text-sm transition-colors hover:bg-slate-50 focus-visible:-outline-offset-2 sm:flex-nowrap sm:px-5">
        {children}
      </Link>
    </li>
  );
}
