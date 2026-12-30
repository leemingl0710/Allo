"use client";

import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useTransition } from "react";
import { MoreButton } from "@/components/more-button";
import { DONE_STEP } from "@/lib/done-limit";

/**
 * 완료된 항목 '더 보기'. 보여 줄 개수를 주소(?done=)에 두고 서버가 다시 그리므로,
 * 펼친 뒤에 완료를 풀거나 지워도 목록과 개수가 어긋나지 않는다.
 */
export function MoreDone({ shown, total }: { shown: number; total: number }) {
  const router = useRouter();
  const path = usePathname();
  const params = useSearchParams();
  const [loading, start] = useTransition();
  if (shown >= total) return null;
  return (
    <MoreButton
      loading={loading}
      remaining={total - shown}
      onClick={() => {
        const p = new URLSearchParams(params);
        p.set("done", String(shown + DONE_STEP));
        start(() => router.replace(`${path}?${p}`, { scroll: false }));
      }}
    />
  );
}
