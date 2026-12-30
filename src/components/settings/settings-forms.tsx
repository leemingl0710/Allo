"use client";

import { useEffect, useRef, useState } from "react";
import { changePassword, deleteAccount, emailChangeCodeStatus, logoutAllDevices, requestEmailChangeCode, updateProfile } from "@/server/actions/profile";
import { Button, Card, Field, Input, Select } from "@/components/ui";
import { handleResult, toast } from "@/components/toast";
import { syncPush } from "@/components/notifications/push-sync";
import { SEND_FAILED_MESSAGE, SEND_MISSING_MESSAGE, SEND_UNKNOWN_MESSAGE, waitForSend } from "@/lib/wait-send";
import { endSession } from "@/lib/memo-drafts";
import { ROLE_LABEL, type Role } from "@/lib/permissions";

/** 주소 입력이 이만큼 멈추면 다 고친 것으로 본다 */
const TYPING_PAUSE_MS = 800;

type SendResult = Exclude<Awaited<ReturnType<typeof waitForSend>>, "stale">;

/** 실패로 남았어도 메일은 왔을 수 있으니 번호 입력칸은 그대로 둔다 */
function notifySendResult(status: SendResult) {
  if (status === "failed") toast(SEND_FAILED_MESSAGE, "error");
  else if (status === "sent") toast("새 이메일로 인증번호를 보냈습니다.");
  else if (status === "unknown") toast(SEND_UNKNOWN_MESSAGE);
  else if (status === "none") toast(SEND_MISSING_MESSAGE, "error");
}

/** 서버(emailSchema)와 같은 방식으로 정리한 주소 */
const normalizeEmail = (email: string) => email.trim().toLowerCase();

export function ProfileForm({ user }: { user: { name: string; email: string } }) {
  const [name, setName] = useState(user.name);
  const [email, setEmail] = useState(user.email);
  const [code, setCode] = useState("");
  const [password, setPassword] = useState("");
  const [sentTo, setSentTo] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  // 메일은 서버가 응답한 뒤에 보내므로 결과를 따로 확인한다. sendSeq가 바뀌면(새 요청·저장·화면 이동) 이전 확인은 버린다.
  const sendSeq = useRef(0);
  useEffect(() => () => void sendSeq.current++, []);
  const [sendResult, setSendResult] = useState<{ to: string; status: SendResult } | null>(null);
  const address = normalizeEmail(email);
  const emailChanged = address !== user.email;
  const codeSent = emailChanged && sentTo === address;

  // 발송 결과는 입력칸이 보낸 주소일 때만 알린다. 고치는 도중에 나온 결과는 보낸 주소로 되돌렸을 때 알리고,
  // 다른 주소를 치다가 보낸 주소를 잠깐 지나갈 때는 알리지 않도록 입력이 멈추기를 기다린다.
  useEffect(() => {
    if (sendResult?.to !== address) return;
    const timer = setTimeout(() => {
      setSendResult(null);
      notifySendResult(sendResult.status);
    }, TYPING_PAUSE_MS);
    return () => clearTimeout(timer);
  }, [sendResult, address, email]);

  function dropSendResult() {
    setSendResult(null);
    return ++sendSeq.current;
  }

  async function sendCode() {
    setBusy(true);
    const before = sendSeq.current;
    const to = address;
    const res = await requestEmailChangeCode(email);
    setBusy(false);
    if (!handleResult(res, "새 이메일로 인증번호를 보내는 중입니다…")) return;
    setSentTo(to);
    setCode("");
    const id = res.ok ? res.data : undefined;
    if (sendSeq.current !== before) return; // 요청하는 사이 화면을 떠났다
    // 새 요청이 받아들여졌을 때만 이전 확인을 버린다
    const seq = dropSendResult();
    const status = id ? await waitForSend(() => emailChangeCodeStatus(id), () => sendSeq.current !== seq) : "unknown";
    if (status !== "stale") setSendResult({ to, status });
  }

  return (
    <form
      className="space-y-4"
      onSubmit={async (e) => {
        e.preventDefault();
        setBusy(true);
        const ok = handleResult(await updateProfile({ name, email, ...(emailChanged && { code, currentPassword: password }) }), "개인정보를 수정했습니다.");
        setBusy(false);
        if (ok) {
          // 저장하면 인증 기록이 지워지므로, 아직 돌고 있는 발송 확인이 '기록 없음'으로 알리지 않게 버린다
          dropSendResult();
          setSentTo(null);
          setCode("");
          setPassword("");
        }
      }}
    >
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="이름">
          <Input value={name} onChange={(e) => setName(e.target.value)} required maxLength={50} />
        </Field>
        <Field label="이메일 (로그인 ID)" hint={emailChanged ? "이메일을 바꾸려면 새 주소로 받은 인증번호와 현재 비밀번호가 필요합니다." : undefined}>
          <Input type="email" value={email} onChange={(e) => setEmail(e.target.value)} required />
        </Field>
      </div>
      {emailChanged && (
        <div className="flex animate-fade-down flex-wrap items-end gap-2 rounded-lg border border-slate-200 bg-slate-50 p-4">
          <Button type="button" variant="secondary" onClick={sendCode} disabled={busy}>
            {codeSent ? "인증번호 다시 받기" : "인증번호 받기"}
          </Button>
          {codeSent && (
            <>
              <Field label="인증번호">
                <Input
                  value={code}
                  onChange={(e) => setCode(e.target.value.replace(/\D/g, "").slice(0, 6))}
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  maxLength={6}
                  className="w-36 tracking-[0.3em]"
                  aria-label="이메일 변경 인증번호"
                />
              </Field>
              <Field label="현재 비밀번호">
                <Input
                  type="password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  autoComplete="current-password"
                  aria-label="이메일 변경 현재 비밀번호"
                />
              </Field>
            </>
          )}
        </div>
      )}
      <Button type="submit" disabled={busy || (emailChanged && (code.length !== 6 || !password))}>
        저장
      </Button>
    </form>
  );
}

export function PasswordForm({ userId }: { userId: string }) {
  const [cur, setCur] = useState("");
  const [next, setNext] = useState("");
  const [confirmPw, setConfirmPw] = useState("");
  return (
    <form
      className="space-y-4"
      onSubmit={async (e) => {
        e.preventDefault();
        if (next !== confirmPw) return handleResult({ ok: false, error: "새 비밀번호가 서로 다릅니다." });
        if (handleResult(await changePassword({ currentPassword: cur, newPassword: next }), "비밀번호를 변경했습니다. 다른 기기에서는 로그아웃됩니다.")) {
          void syncPush(userId);
          setCur("");
          setNext("");
          setConfirmPw("");
        }
      }}
    >
      <div className="grid gap-4 sm:grid-cols-3">
        <Field label="현재 비밀번호">
          <Input type="password" value={cur} onChange={(e) => setCur(e.target.value)} required autoComplete="current-password" />
        </Field>
        <Field label="새 비밀번호" hint="문자, 숫자, 특수문자 포함 8~20자">
          <Input type="password" value={next} onChange={(e) => setNext(e.target.value)} required minLength={8} autoComplete="new-password" />
        </Field>
        <Field label="새 비밀번호 확인">
          <Input type="password" value={confirmPw} onChange={(e) => setConfirmPw(e.target.value)} required minLength={8} autoComplete="new-password" />
        </Field>
      </div>
      <Button type="submit">비밀번호 변경</Button>
    </form>
  );
}

export function LogoutAllForm({ userId }: { userId: string }) {
  const [busy, setBusy] = useState(false);
  return (
    <form
      className="flex flex-wrap items-center justify-between gap-3"
      onSubmit={async (e) => {
        e.preventDefault();
        if (!confirm("이 기기를 포함해 모든 기기에서 로그아웃할까요?")) return;
        setBusy(true);
        const res = await endSession(userId, logoutAllDevices).finally(() => setBusy(false));
        if (res) handleResult(res);
      }}
    >
      <p className="text-sm text-slate-500">이 기기를 포함해 이 계정으로 로그인한 모든 기기에서 로그아웃합니다.</p>
      <Button type="submit" variant="secondary" disabled={busy}>
        모든 기기에서 로그아웃
      </Button>
    </form>
  );
}

type Shared = { id: string; name: string; members: { role: Role; user: { id: string; name: string; email: string } }[] };

export function WithdrawForm({ userId, shared }: { userId: string; shared: Shared[] }) {
  const [password, setPassword] = useState("");
  const [agree, setAgree] = useState(false);
  const [decisions, setDecisions] = useState<Record<string, string>>(() =>
    Object.fromEntries(
      shared.map((p) => {
        // 관리자 → 편집자 → 뷰어 순으로 기본 추천
        const order: Role[] = ["ADMIN", "EDITOR", "VIEWER"];
        const best = [...p.members].sort((a, b) => order.indexOf(a.role) - order.indexOf(b.role))[0];
        return [p.id, best?.user.id ?? "DELETE"];
      }),
    ),
  );
  const [busy, setBusy] = useState(false);

  return (
    <Card className="border-red-200 p-4 sm:p-5">
      <h2 className="text-sm font-semibold text-red-700">회원 탈퇴</h2>
      <ul className="mt-2 list-disc space-y-1 pl-5 text-sm text-slate-600">
        <li>개인 일정·할 일·메모와 혼자 쓰던 프로젝트는 즉시 삭제되며 복구할 수 없습니다.</li>
        <li>공유 프로젝트에 작성한 일정·할 일·메모는 팀 자료로 남고, 작성자가 프로젝트 소유자로 바뀝니다.</li>
      </ul>
      <form
        className="mt-4 space-y-4"
        onSubmit={async (e) => {
          e.preventDefault();
          if (!confirm("정말 탈퇴할까요? 이 작업은 되돌릴 수 없습니다.")) return;
          setBusy(true);
          const res = await endSession(userId, () => deleteAccount({ password, decisions }));
          setBusy(false);
          handleResult(res);
        }}
      >
        {shared.length > 0 && (
          <div className="space-y-2 rounded-lg bg-red-50 p-4">
            <p className="text-sm font-medium">내가 소유한 공유 프로젝트 처리</p>
            {shared.map((p) => (
              <div key={p.id} className="flex flex-wrap items-center gap-2 text-sm">
                <span className="min-w-32 flex-1 font-medium wrap-anywhere">{p.name}</span>
                <Select
                  className="w-auto max-w-full"
                  value={decisions[p.id]}
                  onChange={(e) => setDecisions((d) => ({ ...d, [p.id]: e.target.value }))}
                  aria-label={`${p.name} 처리`}
                >
                  {p.members.map((m) => (
                    <option key={m.user.id} value={m.user.id}>
                      {m.user.name}({ROLE_LABEL[m.role]})에게 소유권 이전
                    </option>
                  ))}
                  <option value="DELETE">프로젝트 삭제 (팀원 자료도 삭제)</option>
                </Select>
              </div>
            ))}
          </div>
        )}
        <Field label="비밀번호 확인">
          <Input type="password" value={password} onChange={(e) => setPassword(e.target.value)} required className="max-w-xs" autoComplete="current-password" />
        </Field>
        <label className="flex cursor-pointer items-center gap-2 text-sm">
          <input type="checkbox" checked={agree} onChange={(e) => setAgree(e.target.checked)} className="[--check:var(--color-red-600)]" />
          위 내용을 확인했으며 탈퇴에 동의합니다.
        </label>
        <Button type="submit" variant="danger" disabled={!agree || busy}>
          탈퇴하기
        </Button>
      </form>
    </Card>
  );
}
