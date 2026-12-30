import { Card, Skeleton } from "@/components/ui";

const rows = (n: number) => Array.from({ length: n }, (_, i) => i);

/**
 * 화면을 불러오는 동안 보이는 뼈대 (각 화면의 loading.tsx에서 쓴다).
 * projects/[id]에는 두지 않는다. loading이 있으면 응답이 먼저 시작되어 없는 프로젝트가 404 대신 200으로 나간다.
 * settings에도 두지 않는다. 뼈대가 먼저 뜨면 /settings#personal-leave 같은 링크가 그 자리로 스크롤되지 않는다.
 * loading이 있는 화면으로 가는 링크는 prefetch={false}로 둔다 (이유는 sidebar.tsx).
 */
export function PageSkeleton({ kind }: { kind: "list" | "grid" | "calendar" }) {
  return (
    // 금방 끝나는 이동에서 뼈대가 번쩍이지 않게 조금 늦게 나타난다
    <div role="status" aria-label="불러오는 중" className="animate-fade-in space-y-5 [animation-delay:120ms]">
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
