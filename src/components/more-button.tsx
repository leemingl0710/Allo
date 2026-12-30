"use client";

import { Button } from "@/components/ui";

/** 목록 끝의 '더 보기'. remaining을 주면 남은 개수를 함께 보여 준다 */
export function MoreButton({ loading, remaining, onClick }: { loading: boolean; remaining?: number; onClick: () => void }) {
  return (
    <Button type="button" variant="secondary" size="sm" className="w-full" disabled={loading} onClick={onClick}>
      {loading ? "불러오는 중…" : remaining === undefined ? "더 보기" : `더 보기 (${remaining}개 남음)`}
    </Button>
  );
}
