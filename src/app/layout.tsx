import type { Metadata, Viewport } from "next";
// 한글 글꼴. 글자 묶음별로 나뉜 파일 중 화면에 쓰인 것만 내려받는다 (외부 CDN 없이 우리 서버에서 제공)
import "pretendard/dist/web/variable/pretendardvariable-dynamic-subset.css";
import "./globals.css";
import { Toaster } from "@/components/toast";

export const metadata: Metadata = {
  title: "Allo",
  description: "프로젝트·일정·할 일·메모를 한곳에서",
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
  themeColor: "#ffffff",
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="ko">
      <body>
        {children}
        <Toaster />
      </body>
    </html>
  );
}
