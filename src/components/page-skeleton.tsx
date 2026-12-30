import clsx from "clsx";
import { Card, Skeleton } from "@/components/ui";

const rows = (n: number) => Array.from({ length: n }, (_, i) => i);

/**
 * 화면을 불러오는 동안 보이는 뼈대 (각 화면의 loading.tsx에서 쓴다).
 * loading이 있으면 응답이 먼저 시작되어 상태 코드를 바꿀 수 없다. 404가 필요한 화면은 바깥 layout에서 확인한다 (projects/[id]/layout.tsx).
 * 뼈대가 먼저 뜨면 주소의 #자리로 스크롤되지 않는다. 그런 링크가 있는 화면은 내용에 ScrollToHash를 넣는다 (settings).
 * loading이 있는 화면으로 가는 링크는 prefetch={false}로 둔다 (이유는 sidebar.tsx).
 */
export function PageSkeleton({ kind }: { kind: "list" | "grid" | "calendar" | "project" | "form" }) {
  return (
    // 금방 끝나는 이동에서 뼈대가 번쩍이지 않게 조금 늦게 나타난다
    <div role="status" aria-label="불러오는 중" className={clsx("animate-fade-in space-y-5 [animation-delay:120ms]", kind === "form" && "max-w-3xl")}>
      <Skeleton className="h-7 w-32" />
      {kind === "grid" ? (
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {rows(6).map((i) => (
            <Card key={i} className="space-y-3 p-4">
              <Skeleton className="w-2/3" />
              <Skeleton className="h-3" />
              <Skeleton className="h-3 w-4/5" />
            </Card>
          ))}
        </div>
      ) : kind === "calendar" ? (
        <Card className="space-y-3 p-4">
          <Skeleton className="h-8 w-48" />
          <Skeleton className="h-[32rem]" />
        </Card>
      ) : kind === "project" ? (
        <>
          <div className="flex gap-6 overflow-hidden border-b border-slate-200 px-3 py-3">
            {rows(6).map((i) => (
              <Skeleton key={i} className="w-14 shrink-0" />
            ))}
          </div>
          <CardSkeleton />
        </>
      ) : kind === "form" ? (
        rows(3).map((i) => <CardSkeleton key={i} />)
      ) : (
        <Card className="divide-y divide-slate-100 px-4 sm:px-5">
          {rows(6).map((i) => (
            <div key={i} className="flex items-center gap-4 py-4">
              <Skeleton className="w-16" />
              <Skeleton className="max-w-xs flex-1" />
              <Skeleton className="ml-auto w-12" />
            </div>
          ))}
        </Card>
      )}
    </div>
  );
}

function CardSkeleton() {
  return (
    <Card className="space-y-4 p-4 sm:p-5">
      <Skeleton className="w-24" />
      <Skeleton className="h-9" />
      <Skeleton className="h-9 w-2/3" />
    </Card>
  );
}

/** 화면 일부(<Suspense>)를 기다리는 동안 그 자리에 두는 뼈대 */
export function SectionSkeleton({ className, children }: { className?: string; children?: React.ReactNode }) {
  return (
    <div role="status" aria-label="불러오는 중" className={clsx("animate-fade-in [animation-delay:120ms]", className)}>
      {children ?? <CardSkeleton />}
    </div>
  );
}
