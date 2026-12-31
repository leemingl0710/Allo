"use client";

import { useCallback, useLayoutEffect, useRef } from "react";

/**
 * 다시 그려도 바뀌지 않는 함수. 부를 때는 늘 마지막으로 그린 화면의 fn을 쓴다.
 * memo로 감싼 목록의 줄·카드에 넘길 누르기·끌기 처리에만 쓴다 (그리는 도중에 부르면 이전 값을 읽는다).
 */
export function useStableCallback<A extends unknown[], R>(fn: (...args: A) => R) {
  const latest = useRef(fn);
  useLayoutEffect(() => {
    latest.current = fn;
  });
  return useCallback((...args: A) => latest.current(...args), []);
}
