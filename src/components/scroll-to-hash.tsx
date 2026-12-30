"use client";

import { useEffect } from "react";

/**
 * loading.tsx가 있는 화면에서 /settings#personal-leave 같은 주소의 자리로 스크롤한다.
 * Next와 브라우저는 뼈대가 떴을 때 자리를 찾고 그치므로, 실제 내용이 그려진 뒤 한 번 더 찾는다. 내용과 함께 그린다.
 */
export function ScrollToHash() {
  useEffect(() => {
    const id = decodeURIComponent(window.location.hash.slice(1));
    if (id) document.getElementById(id)?.scrollIntoView();
  }, []);
  return null;
}
