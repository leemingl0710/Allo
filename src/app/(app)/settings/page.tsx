import { requireUser } from "@/auth";
import { getCompanyAdminData, getOwnedSharedProjects } from "@/server/queries";
import { getLeavePolicy, leaveEnabledSelect, policyOwnerOf } from "@/server/leave";
import { db } from "@/lib/db";
import { appToday, formatDateOnly, toDateOnly } from "@/lib/dates";
import { isLeaveEnabled } from "@/lib/company";
import { describePolicy } from "@/lib/leave";
import {
  CompanyDaysPanel,
  CompanyNameForm,
  InvitePanel,
  LeaveCompanyButton,
  LeavePolicyForm,
  LeaveToggle,
  MemberLeaveTable,
  MyHireDateForm,
} from "@/components/settings/company-forms";
import { Card, PageHeader } from "@/components/ui";
import { LogoutAllForm, PasswordForm, ProfileForm, WithdrawForm } from "@/components/settings/settings-forms";
import { PushToggle } from "@/components/notifications/push-toggle";
import { ScrollToHash } from "@/components/scroll-to-hash";

export const metadata = { title: "설정 · Allo" };

export default async function SettingsPage() {
  const user = await requireUser();
  const today = appToday();
  const companyId = user.companyId;
  const [shared, me, policy, admin] = await Promise.all([
    getOwnedSharedProjects(user.id),
    db.user.findUniqueOrThrow({
      where: { id: user.id },
      select: {
        ...leaveEnabledSelect,
        hireDate: true,
        company: { select: { name: true, inviteCode: true, inviteExpiresAt: true, leaveEnabled: true, _count: { select: { members: true } } } },
      },
    }),
    // 회사 구성원이면 회사 기준, 개인 계정이면 본인 기준
    getLeavePolicy(policyOwnerOf(user.id, companyId)),
    // 회사 관리 영역은 그 회사의 관리자에게만
    companyId && user.isCompanyAdmin ? getCompanyAdminData(companyId, today) : null,
  ]);
  const company = me.company;
  const leaveOn = isLeaveEnabled(me);
  return (
    <div className="stagger max-w-3xl space-y-4">
      <PageHeader title="설정" />
      <Card className="p-4 sm:p-5">
        <h2 className="mb-4 text-sm font-semibold">개인정보</h2>
        <ProfileForm user={user} />
      </Card>
      <Card className="p-4 sm:p-5">
        <h2 className="mb-4 text-sm font-semibold">비밀번호</h2>
        <PasswordForm userId={user.id} />
      </Card>
      <Card className="p-4 sm:p-5">
        <h2 className="mb-4 text-sm font-semibold">로그인한 기기</h2>
        <LogoutAllForm userId={user.id} />
      </Card>
      <Card className="p-4 sm:p-5">
        <h2 className="mb-4 text-sm font-semibold">브라우저 푸시 알림</h2>
        <PushToggle userId={user.id} />
        <p className="mt-3 text-xs text-slate-500">
          일정 알림은 일정마다 설정한 시각에, 할 일은 마감 전날과 당일 오전 9시에 알려 드립니다.
        </p>
      </Card>
      <Card className="p-4 sm:p-5">
        <h2 className="mb-4 text-sm font-semibold">회사</h2>
        {!company ? (
          <p className="text-sm text-slate-500">
            개인 계정입니다. 연차는 아래 &lsquo;내 연차&rsquo;에서 직접 관리합니다. 회사 관리자에게 받은 초대 링크를 열면 그 회사에 합류해 회사 공유일을 함께 보고, 지금까지의 연차를 이어갈지 새로 시작할지 고를 수 있습니다.
          </p>
        ) : (
          <div className="space-y-3">
            <dl className="grid gap-x-2 gap-y-1 text-sm sm:grid-cols-[6rem_1fr] sm:gap-y-2">
              <dt className="text-slate-500">소속</dt>
              <dd>
                {company.name} <span className="text-xs text-slate-400">· {user.isCompanyAdmin ? "회사 관리자" : "구성원"} · {company._count.members}명</span>
              </dd>
              {leaveOn && (
                <>
                  <dt className="text-slate-500">입사일</dt>
                  <dd>{me.hireDate ? formatDateOnly(toDateOnly(me.hireDate)) : <span className="text-slate-400">미등록 (회사 관리자가 입력합니다)</span>}</dd>
                  <dt className="text-slate-500">연차 기준</dt>
                  <dd>{describePolicy(policy)}</dd>
                </>
              )}
            </dl>
            {!user.isCompanyAdmin && <p className="text-xs text-slate-400">회사 관리자가 연차 사용 여부를 정합니다.</p>}
            <LeaveCompanyButton companyName={company.name} />
          </div>
        )}
      </Card>

      {!company && (
        <Card className="p-4 sm:p-5">
          <h2 id="personal-leave" className="mb-1 scroll-mt-20 text-sm font-semibold">
            내 연차
          </h2>
          <div className="mt-3 space-y-4">
            <LeaveToggle enabled={leaveOn} personal />
            {leaveOn && (
              <>
                <p className="text-xs text-slate-500">
                  입사일을 입력하면 연차 기준에 따라 연차가 지급됩니다. 기준을 바꾸면 아직 유효한 연차가 다시 계산되고, 이미 소멸한 연차는 바뀌지 않습니다.
                </p>
                <MyHireDateForm hireDate={me.hireDate ? toDateOnly(me.hireDate) : null} />
                <LeavePolicyForm policy={policy} personal />
              </>
            )}
          </div>
        </Card>
      )}

      {admin && company && (
        <section aria-labelledby="company-admin" className="space-y-4">
          <h2 id="company-admin" className="pt-4 text-base font-semibold">
            회사 관리
          </h2>
          <Card className="p-4 sm:p-5">
            <h3 className="mb-4 text-sm font-semibold">회사 이름 · 초대</h3>
            <div className="space-y-4">
              <CompanyNameForm name={company.name} />
              <InvitePanel
                inviteCode={company.inviteCode}
                expiresAt={company.inviteExpiresAt?.toISOString() ?? null}
                expired={!company.inviteExpiresAt || company.inviteExpiresAt <= new Date()}
              />
            </div>
          </Card>
          <Card className="p-4 sm:p-5">
            <h3 className="mb-4 text-sm font-semibold">연차</h3>
            <div className="space-y-4">
              <LeaveToggle enabled={leaveOn} />
              {leaveOn && (
                <>
                  <p className="text-xs text-slate-500">연차 기준을 저장하면 이 회사 구성원의 아직 유효한 연차가 새 기준으로 다시 계산됩니다. 이미 소멸한 연차는 바뀌지 않습니다.</p>
                  <LeavePolicyForm policy={policy} />
                </>
              )}
            </div>
          </Card>
          <Card className="p-4 sm:p-5">
            <h3 className="mb-1 text-sm font-semibold">{leaveOn ? "구성원 입사일 · 관리자" : "구성원 · 관리자"}</h3>
            {leaveOn && <p className="mb-4 text-xs text-slate-500">입사일을 입력하면 연차 기준에 따라 연차가 지급됩니다.</p>}
            <MemberLeaveTable members={admin.members} meId={user.id} showHireDate={leaveOn} />
          </Card>
          <Card className="p-4 sm:p-5">
            <h3 className="mb-1 text-sm font-semibold">회사 공유일</h3>
            <p className="mb-4 text-xs text-slate-500">창립기념일·워크숍처럼 이 회사 구성원이 함께 보는 휴무·행사일입니다. 법정 공휴일은 따로 등록하지 않아도 달력에 나옵니다.</p>
            <CompanyDaysPanel days={admin.days} />
          </Card>
        </section>
      )}

      <WithdrawForm userId={user.id} shared={shared} />
      <ScrollToHash />
    </div>
  );
}
