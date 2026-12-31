import { db } from "@/lib/db";
import { activeInvite, isInviteCode } from "@/lib/company";
import { SignupFlow } from "./signup-flow";

export const metadata = { title: "회원가입 · Allo" };

export default async function SignupPage({ searchParams }: { searchParams: Promise<{ invite?: string }> }) {
  const { invite } = await searchParams;
  // 초대 링크로 들어왔으면 회사 이름을 보여 주고 가입하면서 합류시킨다 (꺼진 링크면 일반 가입)
  const company = invite && isInviteCode(invite) ? await db.company.findUnique({ where: activeInvite(invite), select: { name: true } }) : null;
  return <SignupFlow invite={company && invite ? { code: invite, companyName: company.name } : undefined} />;
}
