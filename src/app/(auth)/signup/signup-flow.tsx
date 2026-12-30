"use client";

import clsx from "clsx";
import { Building2, Check, ChevronRight, User } from "lucide-react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { startTransition, useActionState, useEffect, useRef, useState } from "react";
import { checkUsername, requestSignupCode, signupAction, signupCodeStatus, verifySignupCode } from "@/server/actions/auth";
import { FAILED_RETRY_SEC, SEND_FAILED_MESSAGE, SEND_MISSING_MESSAGE, SEND_UNKNOWN_MESSAGE, waitForSend } from "@/lib/wait-send";
import { signupPasswordSchema } from "@/lib/validators";
import { Button, Input, Select } from "@/components/ui";
import { Logo } from "@/components/logo";

/** 서버의 RESEND_COOLDOWN_SEC, CODE_TTL_MIN(src/lib/verification.ts)과 맞춘다 */
const COOLDOWN = 60;
const CODE_TTL = 10 * 60;
const DOMAINS = ["naver.com", "gmail.com", "daum.net", "hanmail.net", "kakao.com", "nate.com"];

const inputCls = "h-11 sm:h-11";
const btnCls = "h-11 shrink-0 sm:h-11";
/** 입력칸 옆 버튼(중복 확인, 확인)과 도메인 선택 칸은 같은 폭으로 맞춰 오른쪽 끝선을 정렬한다 */
const sideW = "w-[120px]";

const cardCls =
  "my-6 w-full max-w-[520px] space-y-5 animate-fade-up rounded-2xl border border-slate-200 bg-white px-5 py-8 text-slate-900 shadow-raised sm:px-10 sm:py-10";

/** 가입 유형. param은 주소의 ?type= 값이다 (없거나 모르는 값이면 유형 선택 화면) */
const TYPES = [
  { value: "PERSONAL", param: "personal", label: "개인", hint: "혼자 쓰거나 나중에 초대로 회사에 합류", Icon: User },
  { value: "COMPANY", param: "company", label: "회사", hint: "새 회사를 만들고 관리자가 됩니다", Icon: Building2 },
] as const;

/** 단계 이동은 주소만 바꾼다. 서버를 다시 부르지 않고, 뒤로 가기와 새로고침에도 단계가 유지된다. */
const goToStep = (param?: string) => window.history.pushState(null, "", param ? `/signup?type=${param}` : "/signup");

const mmss = (s: number) => `${String(Math.floor(s / 60)).padStart(2, "0")}:${String(s % 60).padStart(2, "0")}`;

function Row({ label, htmlFor, children }: { label: string; htmlFor: string; children: React.ReactNode }) {
  return (
    <div className="space-y-1.5">
      <label htmlFor={htmlFor} className="block text-[13px] font-bold text-[#1F2328]">
        {label}
        <span aria-hidden="true" className="ml-1 text-red-600">*</span>
      </label>
      {children}
    </div>
  );
}

function Msg({ tone, children }: { tone: "ok" | "err" | "info"; children: React.ReactNode }) {
  return (
    <p
      className={clsx(
        "flex items-center gap-1.5 text-xs",
        tone === "ok" && "text-green-700",
        tone === "err" && "text-red-600",
        tone === "info" && "text-[#4A535C]",
      )}
    >
      {tone === "ok" && <Check className="size-3.5" aria-hidden="true" />}
      {children}
    </p>
  );
}

function Header() {
  return (
    <div className="border-b border-slate-100 pb-5">
      <Logo size={40} className="mb-4" />
      <h1 className="text-2xl font-bold">회원가입</h1>
      <p className="mt-1.5 text-[13px] text-[#4A535C]">회원이 되어 다양한 혜택을 경험해 보세요!</p>
    </div>
  );
}

function LoginLink() {
  return (
    <p className="text-center text-sm text-slate-500">
      이미 계정이 있나요?{" "}
      <Link href="/login" className="font-medium text-brand-600">
        로그인
      </Link>
    </p>
  );
}

/** invite: 초대 링크로 들어온 경우 그 회사 (개인으로 가입하면서 합류) */
export function SignupFlow({ invite }: { invite?: { code: string; companyName: string } }) {
  const typeParam = useSearchParams().get("type");
  const type = invite ? undefined : TYPES.find((t) => t.param === typeParam);
  const [companyName, setCompanyName] = useState("");

  const [username, setUsername] = useState("");
  const [idStatus, setIdStatus] = useState<{ ok: boolean; text: string; value?: string } | null>(null);
  const [checkingId, setCheckingId] = useState(false);

  const [password, setPassword] = useState("");
  const [passwordConfirm, setPasswordConfirm] = useState("");
  const [name, setName] = useState("");

  const [local, setLocal] = useState("");
  const [domain, setDomain] = useState("");
  const email = `${local.trim()}@${domain.trim()}`.toLowerCase();

  const [sent, setSent] = useState(false);
  // 메일은 서버가 응답한 뒤에 보내므로 결과를 따로 확인한다. sendSeq가 바뀌면 이전 확인은 버린다.
  const [sending, setSending] = useState(false);
  const sendSeq = useRef(0);
  useEffect(() => () => void sendSeq.current++, []);
  const [code, setCode] = useState("");
  const [verified, setVerified] = useState(false);
  const [emailMsg, setEmailMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [cooldown, setCooldown] = useState(0);
  const [remaining, setRemaining] = useState(0);

  const [formError, setFormError] = useState<string | null>(null);
  const [state, finish, finishing] = useActionState(signupAction, undefined);

  const idChecked = !!idStatus?.ok && idStatus.value === username.trim().toLowerCase();
  const passwordInvalid = password.length > 0 && !signupPasswordSchema.safeParse(password).success;
  const passwordMismatch = passwordConfirm.length > 0 && password !== passwordConfirm;

  // 단계가 바뀌면 새 화면의 첫머리로 초점을 옮겨 화면 낭독기와 키보드 사용자가 이어 가게 한다 (첫 진입은 제외)
  const stepRef = useRef<HTMLDivElement>(null);
  const shownParam = useRef(type?.param);
  useEffect(() => {
    if (shownParam.current === type?.param) return;
    shownParam.current = type?.param;
    setFormError(null);
    stepRef.current?.focus();
  }, [type?.param]);

  // 재발송 대기 시간, 인증번호 남은 시간
  useEffect(() => {
    if (cooldown <= 0 && remaining <= 0) return;
    const t = setTimeout(() => {
      setCooldown((c) => Math.max(0, c - 1));
      setRemaining((r) => Math.max(0, r - 1));
    }, 1000);
    return () => clearTimeout(t);
  }, [cooldown, remaining]);

  // 가입 처리 중 서버에서 난 오류를 알맞은 자리에 보여 준다
  useEffect(() => {
    if (!state?.error) return;
    if (state.error.includes("인증번호")) {
      setVerified(false);
      setCode("");
      setEmailMsg(state.error);
    } else {
      if (state.error.includes("아이디")) setIdStatus(null);
      setFormError(state.error);
    }
  }, [state]);

  function changeEmail(nextLocal: string, nextDomain: string) {
    // 전체 주소를 붙여 넣으면 @ 앞뒤로 나눈다
    if (nextLocal.includes("@")) [nextLocal, nextDomain] = [nextLocal.split("@")[0], nextLocal.split("@").slice(1).join("@") || nextDomain];
    setLocal(nextLocal);
    setDomain(nextDomain);
    setSent(false);
    setSending(false);
    sendSeq.current++;
    setCode("");
    setRemaining(0);
    setCooldown(0);
    setEmailMsg(null);
  }

  /**
   * 메일이 가지 않았으면 안내하고, 짧게 기다린 뒤 다시 받을 수 있게 한다.
   * 응답만 늦어 실패로 남았는데 메일은 왔을 수도 있으니 번호 입력칸과 남은 시간은 그대로 둔다.
   */
  function sendFailed() {
    sendSeq.current++;
    setSending(false);
    setCooldown(FAILED_RETRY_SEC);
    setEmailMsg(SEND_FAILED_MESSAGE);
  }

  async function checkId() {
    setCheckingId(true);
    const res = await checkUsername(username);
    setCheckingId(false);
    setIdStatus(res.ok ? { ok: true, text: "사용할 수 있는 아이디입니다.", value: res.data } : { ok: false, text: res.error });
  }

  async function sendCode() {
    if (!local.trim() || !domain.trim()) return setEmailMsg("이메일 주소를 입력해 주세요.");
    setBusy(true);
    setEmailMsg(null);
    const res = await requestSignupCode(email);
    const id = res.ok ? res.data : undefined;
    setBusy(false);
    if (!res.ok) return setEmailMsg(res.error);
    setSent(true);
    setCode("");
    setCooldown(COOLDOWN);
    setRemaining(CODE_TTL);
    const seq = ++sendSeq.current;
    setSending(true);
    const status = id ? await waitForSend(() => signupCodeStatus(id), () => sendSeq.current !== seq) : "unknown";
    if (status === "stale") return;
    if (status === "failed") return sendFailed();
    setSending(false);
    if (status === "unknown") setEmailMsg(SEND_UNKNOWN_MESSAGE);
    if (status === "none") {
      setCooldown(0); // 바로 다시 요청할 수 있게
      setEmailMsg(SEND_MISSING_MESSAGE);
    }
  }

  async function confirmCode() {
    if (code.length !== 6) return setEmailMsg("인증번호 6자리를 입력하세요.");
    if (remaining === 0) return setEmailMsg("인증번호가 만료되었습니다. 다시 받아 주세요.");
    setBusy(true);
    setEmailMsg(null);
    const res = await verifySignupCode(email, code);
    setBusy(false);
    if (!res.ok) return res.error === SEND_FAILED_MESSAGE ? sendFailed() : setEmailMsg(res.error);
    // 인증이 끝났으니 아직 돌고 있는 발송 확인은 버린다 (늦게 온 실패·지연 안내가 완료 표시 아래 뜨지 않게)
    sendSeq.current++;
    setSending(false);
    setVerified(true);
    setRemaining(0);
  }

  function resetEmail() {
    setVerified(false);
    changeEmail(local, domain);
  }

  function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setFormError(null);
    const err = !idChecked
      ? "아이디 중복 확인을 해 주세요."
      : passwordInvalid
        ? "비밀번호는 문자, 숫자, 특수문자를 포함해 8~20자로 입력하세요."
        : password !== passwordConfirm
          ? "비밀번호가 일치하지 않습니다."
          : !verified
            ? "이메일 인증을 완료해 주세요."
            : type?.value === "COMPANY" && !companyName.trim()
              ? "회사 이름을 입력하세요."
              : null;
    if (err) return setFormError(err);
    const data = new FormData(e.currentTarget);
    startTransition(() => finish(data));
  }

  const sendLabel = verified
    ? "인증 완료"
    : busy && !sent
      ? "보내는 중…"
      : sent
        ? cooldown > 0
          ? `인증번호 다시 받기 (${cooldown}초)`
          : "인증번호 다시 받기"
        : "인증번호 받기";

  // 가입 처리 중에 뒤로 가면 결과가 유형 선택 화면에서 도착할 수 있어 두 화면 모두에 보여 준다
  // (인증번호 오류는 입력 화면에서는 이메일 칸 아래에 뜨므로 유형 선택 화면에서만 여기에 보인다)
  const choosing = !invite && !type;
  const boxError = formError ?? (choosing && emailMsg === state?.error ? emailMsg : null);
  const errorBox = boxError && (
    <p role="alert" className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">
      {boxError}
    </p>
  );

  if (choosing) {
    return (
      <>
        <div aria-hidden="true" className="fixed inset-0 -z-10 bg-canvas" />
        <div className={cardCls}>
          <Header />
          <div ref={stepRef} tabIndex={-1} role="group" aria-labelledby="su-type-title" className="space-y-3 outline-none">
            <h2 id="su-type-title" className="text-[15px] font-bold">
              가입 유형을 선택해 주세요
            </h2>
            {TYPES.map(({ value, param, label, hint, Icon }) => (
              <button
                key={value}
                type="button"
                onClick={() => goToStep(param)}
                className="flex w-full cursor-pointer items-center gap-4 rounded-xl border border-slate-200 px-4 py-5 text-left shadow-control outline-none transition active:scale-[0.99] hover:border-brand-300 hover:bg-brand-50 focus-visible:border-brand-600 focus-visible:ring-2 focus-visible:ring-brand-200"
              >
                <span className="flex size-11 shrink-0 items-center justify-center rounded-full bg-brand-50 text-brand-600">
                  <Icon className="size-5" aria-hidden="true" />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block text-base font-bold">{label}</span>
                  <span className="mt-0.5 block break-keep text-[13px] text-[#4A535C]">{hint}</span>
                </span>
                <ChevronRight className="size-5 shrink-0 text-[#8A939C]" aria-hidden="true" />
              </button>
            ))}
          </div>
          {errorBox}
          <LoginLink />
        </div>
      </>
    );
  }

  return (
    <>
      <div aria-hidden="true" className="fixed inset-0 -z-10 bg-canvas" />
      <form onSubmit={submit} noValidate className={cardCls}>
        <Header />

        {invite && (
          <div className="rounded border border-brand-100 bg-brand-50 px-3 py-2.5 text-[13px] text-brand-700">
            가입하면 <strong>{invite.companyName}</strong>에 구성원으로 합류합니다.
            <input type="hidden" name="invite" value={invite.code} />
            <input type="hidden" name="accountType" value="PERSONAL" />
          </div>
        )}
        {type && (
          <div
            ref={stepRef}
            tabIndex={-1}
            className="flex items-center justify-between gap-3 rounded border border-brand-100 bg-brand-50 px-3 py-2.5 text-[13px] outline-none"
          >
            <p>
              가입 유형: <strong className="text-brand-700">{type.label}</strong>
            </p>
            <button
              type="button"
              className="shrink-0 text-xs text-[#4A535C] underline hover:text-[#1F2328] disabled:opacity-50"
              disabled={finishing}
              onClick={() => goToStep()}
            >
              가입 유형 변경
            </button>
            <input type="hidden" name="accountType" value={type.value} />
          </div>
        )}
        {type?.value === "COMPANY" && (
          <Row label="회사 이름" htmlFor="su-company">
            <Input
              id="su-company"
              name="companyName"
              value={companyName}
              onChange={(e) => setCompanyName(e.target.value)}
              placeholder="예: 알로 주식회사"
              maxLength={80}
              required
              className={inputCls}
            />
          </Row>
        )}

        <Row label="아이디" htmlFor="su-id">
          <div className="flex gap-2">
            <Input
              id="su-id"
              name="username"
              value={username}
              onChange={(e) => {
                setUsername(e.target.value);
                setIdStatus(null);
              }}
              placeholder="아이디 입력(6~20자)"
              autoComplete="username"
              autoCapitalize="none"
              maxLength={20}
              required
              className={clsx(inputCls, "min-w-0 flex-1")}
            />
            <Button type="button" variant="secondary" className={clsx(btnCls, sideW)} disabled={checkingId || !username.trim()} onClick={checkId}>
              {checkingId ? "확인 중…" : "중복 확인"}
            </Button>
          </div>
          {idStatus && <Msg tone={idStatus.ok ? "ok" : "err"}>{idStatus.text}</Msg>}
        </Row>

        <Row label="비밀번호" htmlFor="su-pw">
          <Input
            id="su-pw"
            name="password"
            type="password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            placeholder="비밀번호 입력 (문자, 숫자, 특수문자 포함 8~20자)"
            autoComplete="new-password"
            maxLength={20}
            required
            className={inputCls}
          />
          {passwordInvalid && <Msg tone="err">문자, 숫자, 특수문자를 모두 포함해 8~20자로 입력하세요.</Msg>}
        </Row>

        <Row label="비밀번호 확인" htmlFor="su-pw2">
          <Input
            id="su-pw2"
            name="passwordConfirm"
            type="password"
            value={passwordConfirm}
            onChange={(e) => setPasswordConfirm(e.target.value)}
            placeholder="비밀번호 재입력"
            autoComplete="new-password"
            maxLength={20}
            required
            className={inputCls}
          />
          {passwordMismatch && <Msg tone="err">비밀번호가 일치하지 않습니다.</Msg>}
        </Row>

        <Row label="이름" htmlFor="su-name">
          <Input
            id="su-name"
            name="name"
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="이름을 입력해 주세요"
            autoComplete="name"
            maxLength={50}
            required
            className={inputCls}
          />
        </Row>

        <Row label="이메일 주소" htmlFor="su-mail">
          <input type="hidden" name="email" value={email} />
          <input type="hidden" name="code" value={code} />
          {/* 이메일 @ 도메인 [도메인 선택] — 선택 칸은 위 버튼들과 같은 폭이라 오른쪽 끝이 맞는다 */}
          <div className="flex flex-wrap items-center gap-2 sm:flex-nowrap">
            <Input
              id="su-mail"
              value={local}
              onChange={(e) => changeEmail(e.target.value, domain)}
              placeholder="이메일 주소"
              autoComplete="email"
              autoCapitalize="none"
              readOnly={verified}
              required
              className={clsx(inputCls, "min-w-0 flex-1 basis-24 read-only:bg-slate-50")}
            />
            <span className="text-sm text-[#4A535C]">@</span>
            <Input
              aria-label="이메일 도메인"
              value={domain}
              onChange={(e) => changeEmail(local, e.target.value)}
              placeholder="도메인"
              autoCapitalize="none"
              readOnly={verified}
              required
              className={clsx(inputCls, "min-w-0 flex-1 basis-24 bg-[#F3F5F7] read-only:bg-slate-50")}
            />
            <Select
              aria-label="도메인 선택"
              value={DOMAINS.includes(domain) ? domain : ""}
              onChange={(e) => changeEmail(local, e.target.value)}
              disabled={verified}
              // 기본 select는 화살표 자리를 따로 잡으므로 오른쪽 여백을 줄여야 "직접 입력"이 잘리지 않는다
              className={clsx(inputCls, "w-full shrink-0 pl-3 pr-1.5 sm:w-[120px]")}
            >
              <option value="">직접 입력</option>
              {DOMAINS.map((d) => (
                <option key={d} value={d}>
                  {d}
                </option>
              ))}
            </Select>
          </div>
          <Button
            type="button"
            variant="secondary"
            className={clsx(btnCls, "w-full")}
            disabled={verified || busy || cooldown > 0}
            onClick={sendCode}
          >
            {verified && <Check className="size-4" aria-hidden="true" />}
            {sendLabel}
          </Button>

          {sent && !verified && (
            <>
              <div className="flex gap-2">
                <div className="relative min-w-0 flex-1">
                  <Input
                    aria-label="인증번호"
                    value={code}
                    onChange={(e) => setCode(e.target.value.replace(/\D/g, "").slice(0, 6))}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") {
                        e.preventDefault();
                        confirmCode();
                      }
                    }}
                    placeholder="인증번호 6자리"
                    inputMode="numeric"
                    autoComplete="one-time-code"
                    maxLength={6}
                    autoFocus
                    className={clsx(inputCls, "pr-16 tracking-[0.2em]")}
                  />
                  <span className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-[13px] tabular-nums text-red-700" aria-live="polite">
                    {remaining > 0 ? mmss(remaining) : "만료"}
                  </span>
                </div>
                <Button type="button" className={clsx(btnCls, sideW)} disabled={busy || code.length !== 6} onClick={confirmCode}>
                  {busy ? "확인 중…" : "확인"}
                </Button>
              </div>
              {sending ? (
                <Msg tone="info">{email}(으)로 인증번호를 보내는 중입니다…</Msg>
              ) : (
                !emailMsg && (
                  <Msg tone="info">{email}(으)로 인증번호를 보냈습니다. 10분 안에 입력해 주세요. 메일이 안 보이면 스팸함을 확인해 주세요.</Msg>
                )
              )}
            </>
          )}
          {emailMsg && <Msg tone="err">{emailMsg}</Msg>}
          {verified && (
            <div className="flex items-center justify-between">
              <Msg tone="ok">이메일 인증이 완료되었습니다.</Msg>
              <button type="button" className="text-xs text-slate-500 underline hover:text-slate-800" onClick={resetEmail}>
                이메일 변경
              </button>
            </div>
          )}
        </Row>

        {errorBox}

        <div className="flex justify-center border-t border-slate-100 pt-6">
          <Button type="submit" className={clsx(btnCls, "w-[160px]")} disabled={!verified || finishing}>
            {finishing ? "처리 중…" : "가입완료"}
          </Button>
        </div>
        <LoginLink />
      </form>
    </>
  );
}
