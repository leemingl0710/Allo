import Link from "next/link";
import { redirect } from "next/navigation";
import { auth, isLiveSession } from "@/auth";
import { db } from "@/lib/db";
import { activeInvite, isInviteCode } from "@/lib/company";
import { AuthCard } from "../../auth-card";
import { getLeaveSummary, hasPersonalLeave } from "@/server/leave";
import { formatDays } from "@/lib/leave";
import { JoinButton } from "./join-button";

export const metadata = { title: "회사 초대 · Allo" };

/** 초대 링크: 로그인하지 않아도 열린다. 회사 이름을 보여 주고 합류 · 로그인 · 가입으로 안내 */
export default async function JoinPage({ params }: { params: Promise<{ code: string }> }) {
  const { code } = await params;
  const [session, company] = await Promise.all([
    auth(),
    isInviteCode(code) ? db.company.findUnique({ where: activeInvite(code), select: { id: true, name: true, leaveEnabled: true } }) : null,
  ]);
  const found = session?.user?.id
    ? await db.user.findUnique({ where: { id: session.user.id }, select: { companyId: true, sessionVersion: true, company: { select: { name: true } } } })
    : null;
  const me = found && (await isLiveSession(session!, found)) ? found : null;
  // 끝난 세션의 쿠키가 남아 있으면 로그인 화면이 열리지 않아 초대가 끊긴다. 먼저 지우고 돌아온다
  if (session && !me && isInviteCode(code)) redirect(`/logout?next=/join/${code}`);
  // 개인 계정으로 쓰던 연차가 있으면 합류할 때 이어갈지 새로 시작할지 고르게 한다
  const personal =
    me && !me.companyId && company && (await hasPersonalLeave(db, session!.user!.id!))
      ? await getLeaveSummary(session!.user!.id!)
      : null;

  return (
    <AuthCard>
      {!company ? (
        <div className="space-y-3">
          <p className="font-semibold">초대 링크를 쓸 수 없습니다</p>
          <p className="text-sm text-slate-500">링크가 만료되었거나 꺼져 있습니다. 회사 관리자에게 새 링크를 받으세요.</p>
          <Link href={me ? "/today" : "/login"} className="inline-block text-sm font-medium text-brand-600">
            {me ? "홈으로" : "로그인"}
          </Link>
        </div>
      ) : (
        <div className="space-y-4">
          <div className="rounded-lg bg-slate-50 px-4 py-3">
            <p className="text-xs text-slate-500">회사 초대</p>
            <h2 className="mt-0.5 text-base font-semibold">{company.name}</h2>
          </div>
          {!me ? (
            <div className="space-y-2">
              <p className="text-sm text-slate-500">로그인하거나 가입하면 이 회사에 합류합니다.</p>
              <Link
                href={`/login?next=/join/${code}`}
                className="flex h-10 items-center justify-center rounded-lg bg-brand-600 text-sm font-medium text-white shadow-control transition hover:bg-brand-700 active:scale-[0.98]"
              >
                로그인하고 합류
              </Link>
              <Link
                href={`/signup?invite=${code}`}
                className="flex h-10 items-center justify-center rounded-lg border border-slate-200 text-sm font-medium text-slate-700 shadow-control transition hover:border-slate-300 hover:bg-slate-50 active:scale-[0.98]"
              >
                가입하고 합류
              </Link>
            </div>
          ) : me.companyId === company.id ? (
            <p className="text-sm text-slate-500">
              이미 이 회사 구성원입니다.{" "}
              <Link href="/today" className="font-medium text-brand-600">
                홈으로
              </Link>
            </p>
          ) : me.companyId ? (
            <p className="text-sm text-slate-500">
              이미 &apos;{me.company?.name}&apos;에 속해 있습니다. 한 사람은 한 회사에만 속할 수 있어, 설정에서 회사를 나간 뒤 다시 열어 주세요.
            </p>
          ) : (
            <JoinButton
              code={code}
              companyLeaveOff={!company.leaveEnabled}
              personal={
                personal && {
                  hireDate: personal.hireDate,
                  granted: formatDays(personal.granted),
                  used: formatDays(personal.used),
                  remaining: formatDays(personal.remaining),
                }
              }
            />
          )}
        </div>
      )}
    </AuthCard>
  );
}
