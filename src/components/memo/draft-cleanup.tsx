"use client";

import { useEffect } from "react";
import { claimDrafts, markLeftDrafts } from "@/lib/memo-drafts";

/** 로그인 화면: 끝난 세션이 남긴 메모 임시저장에 기한을 매긴다 */
export function MarkLeftDrafts() {
  useEffect(() => markLeftDrafts(), []);
  return null;
}

/** 로그인한 화면: 이 사용자의 임시저장은 이어서 쓰고 다른 사용자의 것은 지운다 */
export function ClaimDrafts({ userId }: { userId: string }) {
  useEffect(() => claimDrafts(userId), [userId]);
  return null;
}
