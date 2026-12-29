import { Logo } from "@/components/logo";

/** 오른쪽 그림: 프로젝트 일정이 채워지는 간트차트 (장식이라 읽어 주지 않는다). from · span은 12칸 기준 */
const BARS = [
  { name: "요구사항 정리", from: 0, span: 4, color: "bg-brand-300" },
  { name: "화면 설계", from: 2, span: 4, color: "bg-brand-200" },
  { name: "서버 개발", from: 4, span: 5, color: "bg-brand-400" },
  { name: "화면 개발", from: 5, span: 5, color: "bg-brand-300" },
  { name: "통합 점검", from: 9, span: 3, color: "bg-brand-100" },
];

/** 로그인 · 초대 화면의 로고 + 카드. 넓은 화면에서는 오른쪽에 제품 그림을 함께 둔다 */
export function AuthCard({ children }: { children: React.ReactNode }) {
  return (
    <div className="grid w-full max-w-sm animate-fade-up overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-raised lg:max-w-4xl lg:grid-cols-2">
      <div className="stagger px-6 py-8 sm:px-10 sm:py-12">
        <div className="mb-8">
          <Logo size={40} className="mb-5" />
          <h1 className="text-2xl font-semibold">Allo</h1>
          <p className="mt-1 text-sm text-slate-500">프로젝트·일정·할 일·메모를 한곳에서</p>
        </div>
        <div>{children}</div>
      </div>
      <div aria-hidden className="relative hidden flex-col justify-center bg-brand-900 px-10 lg:flex">
        <div className="absolute inset-y-0 left-10 right-10 grid grid-cols-6 divide-x divide-white/8 border-x border-white/8">
          {Array.from({ length: 6 }, (_, i) => (
            <span key={i} />
          ))}
        </div>
        <div className="absolute inset-y-0 left-[62%] w-px bg-white/40" />
        <ul className="relative space-y-5">
          {BARS.map((b, i) => (
            <li key={b.name} style={{ marginLeft: `${(b.from / 12) * 100}%`, width: `${(b.span / 12) * 100}%` }}>
              <p className="mb-1.5 animate-fade-in whitespace-nowrap text-xs text-brand-100" style={{ animationDelay: `${300 + i * 110}ms` }}>
                {b.name}
              </p>
              <div className={`h-2.5 origin-left animate-grow-x rounded-sm ${b.color}`} style={{ animationDelay: `${300 + i * 110}ms` }} />
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}
