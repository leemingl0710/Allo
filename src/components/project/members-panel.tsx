"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { cancelInvite, changeMemberRole, inviteMember, leaveProject, removeMember, transferOwnership } from "@/server/actions/members";
import { Badge, Button, Card, Input, Select } from "@/components/ui";
import { handleResult } from "@/components/toast";
import { canManageMember, ROLE_LABEL, type Role } from "@/lib/permissions";
import { formatDate } from "@/lib/dates";

type Member = { role: Role; user: { id: string; name: string; email: string } };
type Invite = { id: string; role: Role; createdAt: string; invitee: { name: string; email: string } };

const ROLE_DESC: Record<Role, string> = {
  OWNER: "모든 권한, 프로젝트 삭제·소유권 이전",
  ADMIN: "팀원 초대·관리, 프로젝트 정보 수정, 콘텐츠 편집",
  EDITOR: "일정·할 일·메모 추가/수정/삭제",
  VIEWER: "읽기 전용",
};

export function MembersPanel({
  projectId,
  myRole,
  myId,
  members,
  invites,
}: {
  projectId: string;
  myRole: Role;
  myId: string;
  members: Member[];
  invites: Invite[];
}) {
  const router = useRouter();
  const [email, setEmail] = useState("");
  const [role, setRole] = useState<Role>("EDITOR");
  const canManage = myRole === "OWNER" || myRole === "ADMIN";
  const assignable: Role[] = myRole === "OWNER" ? ["ADMIN", "EDITOR", "VIEWER"] : ["EDITOR", "VIEWER"];

  async function invite(e: React.FormEvent) {
    e.preventDefault();
    if (handleResult(await inviteMember(projectId, { email, role }), "초대를 보냈습니다.")) setEmail("");
  }

  return (
    <div className="stagger space-y-4">
      {canManage && (
        <Card className="p-4 sm:p-5">
          <h3 className="mb-3 text-sm font-semibold">팀원 초대</h3>
          <form onSubmit={invite} className="flex flex-wrap gap-2">
            <Input type="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="가입한 사용자의 이메일" required className="min-w-0 flex-1 basis-full sm:basis-56" />
            <Select value={role} onChange={(e) => setRole(e.target.value as Role)} className="w-auto flex-1 sm:flex-none">
              {assignable.map((r) => (
                <option key={r} value={r}>{ROLE_LABEL[r]}</option>
              ))}
            </Select>
            <Button type="submit">초대</Button>
          </form>
          <p className="mt-3 text-xs text-slate-500">초대받은 사람의 알림함에 초대가 도착하며, 수락하면 멤버가 됩니다.</p>
        </Card>
      )}

      <Card>
        <ul className="divide-y divide-slate-100">
          {members.map((m) => {
            const isMe = m.user.id === myId;
            const manageable = !isMe && canManageMember(myRole, m.role);
            return (
              <li key={m.user.id} className="flex flex-wrap items-center gap-x-3 gap-y-2 px-4 py-3 sm:px-5">
                <div className="flex size-9 shrink-0 items-center justify-center rounded-full bg-brand-100 text-sm font-semibold text-brand-800">
                  {m.user.name.slice(0, 1)}
                </div>
                <div className="min-w-[9rem] flex-1">
                  <p className="truncate text-sm font-medium">
                    {m.user.name} {isMe && <span className="text-xs text-slate-400">(나)</span>}
                  </p>
                  <p className="truncate text-xs text-slate-400">{m.user.email}</p>
                </div>
                <div className="ml-auto flex flex-wrap items-center justify-end gap-2">
                {manageable ? (
                  <Select
                    value={m.role}
                    onChange={async (e) => handleResult(await changeMemberRole(projectId, m.user.id, e.target.value), "역할을 변경했습니다.")}
                    className="w-auto"
                    aria-label={`${m.user.name} 역할`}
                  >
                    {assignable.includes(m.role) ? null : <option value={m.role}>{ROLE_LABEL[m.role]}</option>}
                    {assignable.map((r) => (
                      <option key={r} value={r}>{ROLE_LABEL[r]}</option>
                    ))}
                  </Select>
                ) : (
                  <Badge className={m.role === "OWNER" ? "bg-brand-50 text-brand-700" : "bg-slate-100 text-slate-600"}>{ROLE_LABEL[m.role]}</Badge>
                )}
                {myRole === "OWNER" && !isMe && (
                  <Button
                    size="sm"
                    variant="secondary"
                    onClick={async () =>
                      confirm(`${m.user.name}님에게 소유권을 넘길까요? 나는 관리자가 됩니다.`) &&
                      handleResult(await transferOwnership(projectId, m.user.id), "소유권을 이전했습니다.")
                    }
                  >
                    소유권 이전
                  </Button>
                )}
                {manageable && (
                  <Button
                    size="sm"
                    variant="ghost"
                    className="text-red-600 hover:bg-red-50"
                    onClick={async () =>
                      confirm(`${m.user.name}님을 프로젝트에서 내보낼까요?`) &&
                      handleResult(await removeMember(projectId, m.user.id), "팀원을 삭제했습니다.")
                    }
                  >
                    내보내기
                  </Button>
                )}
                {isMe && myRole !== "OWNER" && (
                  <Button
                    size="sm"
                    variant="ghost"
                    className="text-red-600 hover:bg-red-50"
                    onClick={async () => {
                      if (confirm("이 프로젝트에서 나갈까요?") && handleResult(await leaveProject(projectId), "프로젝트에서 나왔습니다."))
                        router.push("/today");
                    }}
                  >
                    나가기
                  </Button>
                )}
                </div>
              </li>
            );
          })}
        </ul>
      </Card>

      {invites.length > 0 && (
        <Card className="p-4 sm:p-5">
          <h3 className="mb-3 text-sm font-semibold">대기 중인 초대</h3>
          <ul className="space-y-2">
            {invites.map((i) => (
              <li key={i.id} className="flex items-center gap-3 text-sm">
                <span className="flex-1 wrap-anywhere">
                  {i.invitee.name} <span className="text-slate-400">({i.invitee.email})</span>
                </span>
                <Badge className="bg-slate-100 text-slate-600">{ROLE_LABEL[i.role]}</Badge>
                <span className="text-xs text-slate-400">{formatDate(i.createdAt)}</span>
                {canManage && (
                  <Button size="sm" variant="ghost" onClick={async () => handleResult(await cancelInvite(i.id), "초대를 취소했습니다.")}>
                    취소
                  </Button>
                )}
              </li>
            ))}
          </ul>
        </Card>
      )}

      <Card className="p-4 sm:p-5">
        <h3 className="mb-3 text-sm font-semibold">역할별 권한</h3>
        <dl className="grid gap-1 text-sm sm:grid-cols-[auto_1fr] sm:gap-x-6 sm:gap-y-2">
          {(Object.keys(ROLE_DESC) as Role[]).map((r) => (
            <div key={r} className="contents">
              <dt className="font-medium">{ROLE_LABEL[r]}</dt>
              <dd className="text-slate-500">{ROLE_DESC[r]}</dd>
            </div>
          ))}
        </dl>
      </Card>
    </div>
  );
}
