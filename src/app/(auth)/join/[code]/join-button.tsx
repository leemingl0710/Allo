"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { joinCompany } from "@/server/actions/company";
import { Button } from "@/components/ui";
import { handleResult } from "@/components/toast";

export function JoinButton({ code }: { code: string }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  return (
    <Button
      type="button"
      className="w-full"
      disabled={busy}
      onClick={async () => {
        setBusy(true);
        const res = await joinCompany(code);
        setBusy(false);
        if (handleResult(res, res.ok ? `'${res.data?.name}'에 합류했습니다.` : undefined)) router.push("/today");
      }}
    >
      이 회사에 합류
    </Button>
  );
}
