import { Logo } from "@/components/logo";

/** 로그인 화면의 로고 + 카드 */
export function AuthCard({ children }: { children: React.ReactNode }) {
  return (
    <div className="w-full max-w-sm">
      <div className="mb-6 text-center">
        <Logo size={44} className="mx-auto mb-3" />
        <h1 className="text-xl font-bold">Allo</h1>
        <p className="mt-1 text-sm text-slate-500">프로젝트·일정·할 일·메모를 한곳에서</p>
      </div>
      <div className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm">{children}</div>
    </div>
  );
}
