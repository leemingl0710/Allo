# Allo

프로젝트 · 일정 · 할 일 · 메모를 한곳에서 관리하는 웹앱.

**스택**: Next.js 15 (App Router, Server Actions) · TypeScript · Tailwind CSS · Prisma 6 + PostgreSQL · Auth.js v5 · FullCalendar 6 · rrule · web-push

## 기능

| 요구사항 | 위치 |
|---|---|
| 달력으로 일정 관리 (월/주/일, 드래그로 이동) | `/calendar` |
| 일정 상태: 시작 전 / 진행 중 / QA / 완료 | 일정 편집 창, 프로젝트 **일정 보드**(칸반, 드래그로 상태 변경) |
| 프로젝트 추가/삭제 | 사이드바 `+`, 프로젝트에 마우스를 올리면 삭제 버튼 |
| 프로젝트별 일정 · 할 일 · 진행도 | `/projects/[id]` (개요 · 일정 보드 · 달력 · 할 일 · 메모 · 멤버) |
| 오늘 할 일 / 마감 임박 모아 보기 | `/today` (오늘 일정, 오늘 마감, 기한 지남, 3일 내 마감) |
| 달력 필터: 프로젝트별 · 상태별 | 달력 상단 필터 (선택 내용은 브라우저에 저장) |
| 매일/매주/매월 루틴 · 정기 일정 | `/routines`, 일정 편집 창의 **반복** |
| 독립 메모 + 프로젝트/일정에 연결한 메모 (작업 노트 · 회고 · 참고 링크) | `/memos`, 프로젝트 메모 탭, 일정 편집 창 |
| 메모 키워드 검색, 상단 고정 | `/memos` |
| 일정·마감 알림 (알림 센터 + 브라우저 푸시) | `/notifications`, 알림 워커 |
| 프로젝트·일정·할 일·메모 통합 검색 | 상단 검색창 → `/search` |
| 회원가입 / 로그인 / 개인정보 수정 / 비밀번호 변경 / 탈퇴 | `/signup`, `/login`, `/settings` |
| 가입 전 이메일 인증, 이메일 변경 시 재인증 (6자리 인증번호) | `/signup` → 이메일 → 인증번호 → 정보 입력 |
| 개인 자료 비공개, 공유 프로젝트에 팀원 초대·삭제, 역할 권한 | 프로젝트 **멤버** 탭 |
| 달력에 법정 공휴일·대체공휴일, 회사 공유일(휴무·행사) 표시 | `/calendar` (필터의 **공휴일·회사 공유일**) |
| 회사로 가입(새 회사 + 관리자) 또는 개인으로 가입, 초대 링크로 회사 합류 · 나가기 · 내보내기 | `/signup`, `/join/<코드>`, `/settings` |
| 연차 기준(입사일/회계연도, 기본 일수, 근속 가산) 설정 → 구성원에게 자동 지급 | `/settings` → **회사 관리** (그 회사 관리자만) |
| 연차 기능 켜기·끄기 (개인 계정은 본인, 회사는 관리자가 전체 구성원에게) | `/settings` → **내 연차** / **회사 관리** |
| 연차 사용: 달력 월 보기에서 날짜를 누르거나 끌어 바로 등록(종일·오전/오후 반차), 눌러서 취소 | `/calendar` |
| 홈에서 연차 현황(사용·잔여, 누르면 지급·사용 내역과 사용 예정 취소) | `/today` |

### 연차 · 공휴일

- **회사**: 가입할 때 *개인*(기본) 또는 *회사*를 고릅니다. 회사로 가입하면 그 이름으로 회사가 만들어지고 가입한 사람이 관리자가 됩니다. 관리자는 설정 → 회사 관리에서 초대 링크를 만들고(30일 동안 유효, 다시 만들면 예전 링크는 무효), 끌 수 있습니다. 구성원을 내보내면 링크가 꺼지므로 필요하면 새로 만듭니다. 링크를 연 개인 계정이나 링크로 가입한 사람은 그 회사 구성원이 됩니다. 한 사람은 한 회사에만 속합니다.
- **회사 관리자**: 같은 회사 구성원을 관리자로 지정·해제하고 내보낼 수 있습니다. 관리자는 최소 한 명이어야 하고, 다른 구성원이 남아 있으면 마지막 관리자는 나가거나 탈퇴할 수 없습니다. 연차 기준 · 회사 공유일 · 구성원 입사일은 회사마다 따로이고, 서버 액션은 같은 회사의 관리자인지 확인합니다.
- **개인 계정**(회사 없음): 입사일과 연차 기준을 본인이 설정에서 정하고, 달력에는 법정 공휴일만 나옵니다. 회사 공유일은 그 회사 구성원에게만 보입니다.
- **연차 켜기·끄기**: 기본은 켜짐입니다. 회사 구성원은 `Company.leaveEnabled`, 개인 계정은 `User.leaveEnabled`를 따릅니다(`isLeaveEnabled`, `src/lib/company.ts`). 끄면 연차 화면을 모두 숨기고 서버도 연차 등록·취소·설정을 거절하지만, 기록은 지우지 않아 다시 켜면 그대로 이어집니다.
- **기존 설치 업그레이드**: 마이그레이션 `20261228090000_companies`는 기존 사용자를 한 회사로 묶지 않고 모두 개인 계정으로 둡니다(서로 모르는 사용자의 정보가 한 관리자에게 보이지 않게). 회사가 필요하면 회사로 새로 가입해 초대 링크로 구성원을 모으세요.
- **지급**: 관리자가 구성원의 입사일을 입력하면 연차 기준에 따라 지급됩니다. 기본값은 근로기준법과 같습니다(1년 미만 매월 1일, 근속 1년 15일, 2년마다 1일 가산, 최대 25일). 회계연도 기준이면 첫 회계연도에 근무 비율만큼(0.5일 단위 올림) 지급합니다. 기준을 바꾸면 아직 유효한 지급분만 다시 계산하고, 소멸한 지급분은 그대로 둡니다. 규칙: `src/lib/leave.ts`
- **사용**: 본인이 달력에서 바로 등록하고 승인 단계는 없습니다. 차감 일수는 주말·공휴일·회사 휴무일(공유일 중 *휴무*)을 뺀 근무일 수이고, 회사 *행사*일은 근무일로 셉니다. 잔여보다 많거나 이미 등록한 날과 겹치면 막습니다. 아직 지나지 않은(오늘 포함) 연차는 취소할 수 있고, 취소한 내역은 지우지 않고 남깁니다.
- **잔여** = 오늘 유효한 지급분 합계 − 그 기간에 쓴 연차 합계. 지급(`LeaveGrant`)과 사용(`LeaveUsage`)을 한 줄씩 쌓아 두고 합계로 계산합니다.
- **공휴일**: `src/lib/holidays.ts`. 음력 명절(설날·부처님오신날·추석)은 날짜표(현재 2024~2030년)를 쓰므로 해가 바뀌기 전에 다음 해를 추가하세요. 선거일·임시공휴일은 확정된 것만 들어 있고, 그 밖의 쉬는 날은 회사 공유일로 등록하면 됩니다.

### 권한

| 역할 | 보기 | 일정·할 일·메모 편집 | 팀원 초대·역할 변경·내보내기 | 프로젝트 수정 | 프로젝트 삭제·소유권 이전 |
|---|---|---|---|---|---|
| 소유자 | ✓ | ✓ | ✓ | ✓ | ✓ |
| 관리자 | ✓ | ✓ | ✓ (소유자·관리자 제외) | ✓ | |
| 편집자 | ✓ | ✓ | | | |
| 뷰어 | ✓ | | | | |

- 프로젝트에 속하지 않은 일정·할 일·메모는 작성자 본인만 볼 수 있습니다.
- 모든 서버 액션은 `src/lib/authz.ts`의 권한 검사를 거칩니다. 규칙 자체는 `src/lib/permissions.ts`에 있습니다.
- 탈퇴하면 개인 자료는 삭제됩니다. 팀원이 있는 내 소유 프로젝트는 소유권을 넘기거나 삭제하도록 선택하게 되고, 공유 프로젝트에 남긴 자료는 팀 자료로 보존됩니다. 프로젝트에서 나가거나 내보내진 사람이 만든 자료는 작성자가 프로젝트 소유자로 바뀝니다.

## 로컬 실행

Node 20 이상이 필요합니다. Docker는 필요 없습니다.

```bash
npm install
cp .env.example .env          # AUTH_SECRET, VAPID 키를 채운다 (아래 참고)
npm run db:start              # 터미널 1: 로컬 PostgreSQL (포트 5433, 데이터는 ./.pgdata)
npx prisma migrate dev        # 터미널 2: 테이블 생성
npm run db:seed               # (선택) 데모 데이터
npm run dev                   # http://localhost:3000
npm run worker                # 터미널 3: 알림 워커 (1분마다 알림 생성 + 푸시 발송)
```

데모 계정 (비밀번호 `password123`): `demo@allo.app`('Allo 데모' 회사 관리자) / `team@allo.app`(같은 회사 구성원) / `solo@allo.app`(회사 없는 개인 계정)

키 생성:

```bash
openssl rand -base64 32                 # AUTH_SECRET
npx web-push generate-vapid-keys        # NEXT_PUBLIC_VAPID_PUBLIC_KEY / VAPID_PRIVATE_KEY
openssl rand -hex 24                    # CRON_SECRET (서버리스 배포에서만 필요)
```

Docker를 쓰고 싶다면 `npm run db:start` 대신 `docker compose up -d`를 실행하면 됩니다. 접속 정보는 같습니다.

## Supabase로 옮기기

DB만 Supabase를 쓰고 인증은 Auth.js를 그대로 씁니다. 코드는 바꿀 필요가 없습니다.

1. Supabase에서 프로젝트를 만든 뒤 **Connect → ORMs → Prisma**에서 연결 문자열 두 개를 복사합니다.
2. `.env`를 다음처럼 바꿉니다.
   ```
   DATABASE_URL="postgresql://postgres.<ref>:<pw>@aws-0-<region>.pooler.supabase.com:6543/postgres?pgbouncer=true&connection_limit=5"
   DIRECT_URL="postgresql://postgres.<ref>:<pw>@aws-0-<region>.pooler.supabase.com:5432/postgres"
   ```
   호스트 이름은 Connect 화면에 나온 것을 그대로 쓰고, `DATABASE_URL` 끝의 옵션만 위와 같은지 확인합니다. 비밀번호에 `@`, `#`, `/` 같은 특수문자가 있으면 URL 인코딩합니다(`@` → `%40`). 각 값의 뜻은 [아래](#supabase-연결-설정)에 있습니다.
3. `npx prisma migrate deploy`를 실행합니다 (`pg_trgm` 확장도 마이그레이션이 만듭니다). 필요하면 `npm run db:seed`도 실행합니다.

> **Vercel 운영 배포:** 운영(production) 빌드는 `vercel-build` 스크립트로 `prisma migrate deploy`를 먼저 돌린 뒤 빌드합니다. 새 마이그레이션은 main에 머지되면 운영 DB에 자동으로 적용되고, 미리보기 배포는 DB를 건드리지 않습니다.

나중에 개인 서버로 옮길 때는 `pg_dump`로 덤프를 떠서 복원하고 연결 문자열만 바꾸면 됩니다.

> **Supabase에서 스키마를 바꿀 때 주의:** Supabase에 기본으로 설치된 확장 기능(`pgcrypto` 등) 때문에 `prisma migrate dev`가 **DB 초기화(reset)를 제안합니다. 데이터가 모두 지워지니 동의하지 마세요.** 대신 변경분 SQL을 만들어 적용합니다.
> ```bash
> git show HEAD:prisma/schema.prisma > /tmp/old.prisma
> mkdir -p prisma/migrations/$(date +%Y%m%d%H%M%S)_변경이름
> npx prisma migrate diff --from-schema-datamodel /tmp/old.prisma --to-schema-datamodel prisma/schema.prisma --script > prisma/migrations/<방금 만든 폴더>/migration.sql
> npx prisma migrate deploy && npx prisma generate
> ```
> 스키마를 바꾼 뒤에는 `npm run dev`를 재시작하세요. 실행 중인 서버는 이전 Prisma 클라이언트를 계속 씁니다.

### Supabase 연결 설정

| 변수 | 연결 | 쓰는 곳 |
|---|---|---|
| `DATABASE_URL` | Transaction pooler, 포트 **6543**, `?pgbouncer=true&connection_limit=5` | 앱(Vercel 함수) |
| `DIRECT_URL` | Session pooler, 포트 **5432**, 옵션 없음 | `prisma migrate deploy`(Vercel 운영 빌드) |

- **`pgbouncer=true`는 꼭 넣습니다.** Supabase의 공용 풀러는 트랜잭션 모드에서 prepared statement를 지원하지 않습니다. 빼면 `prepared statement ... already exists` 같은 오류가 날 수 있습니다. 대신 쿼리마다 DB를 오가는 횟수가 늘어납니다.
- **`connection_limit=5`**: 함수 인스턴스 하나가 여는 최대 연결 수입니다. 한 화면이 쿼리 여러 개를 동시에 보내므로 `1`이면 한 줄로 서서 몇 배 느려집니다. 무료 플랜은 풀러에 붙는 연결이 200개, 풀러가 DB에 여는 연결이 기본 15개까지입니다. 연결 수 초과 오류가 나면 `3`으로 낮추세요.
- **`DIRECT_URL`에 `db.<ref>.supabase.co`를 쓰지 마세요.** 이 직접 연결 주소는 IPv4 추가 기능이 없으면 IPv6 전용이라 Vercel 빌드에서 연결하지 못할 수 있습니다. Session pooler는 IPv4를 지원합니다.
- Vercel에서 값을 바꾼 뒤에는 **다시 배포**해야 적용됩니다.

## 이메일 인증 (Resend)

가입은 **이메일 → 6자리 인증번호 확인 → 이름·비밀번호 입력** 순서로 진행되고, 인증해야만 계정이 만들어집니다. 설정에서 이메일을 바꿀 때도 새 주소로 받은 인증번호와 현재 비밀번호가 필요하고, 바뀐 뒤 이전 주소로 안내 메일을 보냅니다.

- 인증번호는 10분 동안 유효하고, 5번 틀리면 무효가 됩니다. 재발송은 60초 간격으로만 됩니다.
- 인증번호 요청은 IP별로 10분에 10번 · 하루 40번, 이메일 변경은 사용자별로도 10분에 5번 · 하루 20번까지이고, 서비스 전체로는 한 시간 60통, 하루 400통까지만 보냅니다. 메일 발송이 확실히 실패한 요청은 이 횟수에서 빼는 대신 실패로 따로 세어 받는 주소별 10분에 10번, IP별 10분에 20번 · 한 시간 60번, 사용자별 10분에 10번 · 한 시간 30번, 서비스 전체 10분에 100번까지만 받습니다. 없는 주소나 가득 찬 메일함처럼 받는 쪽 문제로 실패한 요청은 실제로 한 번 보낸 것이므로 위의 요청 횟수와 발송 수에도 그대로 세고, 서비스 전체 실패 횟수에는 세지 않습니다. 로그인 실패, 잘못된 API 키, 발송 한도 초과처럼 메일 계정 문제로 실패하면 5분 동안 발송을 멈추고, 그동안의 요청은 바로 실패로 알립니다. 메일이 갔는지 알 수 없는 요청은 그대로 셉니다. 값은 `src/lib/rate-limit.ts`의 `MAIL_LIMITS`와 `MAIL_FAILURE_LIMITS`에 있습니다. 개발용 메일함을 쓸 때는 전체 상한과 localhost의 IP 제한을 적용하지 않습니다.
- 로그인은 한 IP에서 한 계정에 10분에 10번 · 한 시간 20번, 계정 전체로 한 시간 50번, IP별로 10분에 30번 · 하루 200번까지 틀릴 수 있습니다. 그 계정으로 로그인한 적 있는 기기는 이 제한 대신 기기별로 10분에 10번 · 한 시간 20번까지 틀릴 수 있습니다. 계정 전체 제한에 걸린 동안 처음 쓰는 기기에서는 계정 이메일로 받은 인증번호와 비밀번호를 함께 입력하면 그 기기를 등록하고 로그인합니다(번호 요청 하나로 5번 · 계정마다 한 시간 2,000번까지 시도, 맞는 번호로 비밀번호를 틀리는 것은 계정마다 한 시간 10번까지, 요청은 IP별로 10분에 10번 · 하루 40번, 새 번호는 계정마다 5분 간격으로 한 시간 5통 · 하루 10통까지 발송). 로그인한 뒤의 현재 비밀번호 확인(비밀번호 변경 · 이메일 변경 · 탈퇴를 합쳐)은 사용자별로 10분에 10번 · 한 시간 20번까지 틀릴 수 있습니다. 맞힌 시도는 세지 않습니다. 가입 화면의 아이디 중복 확인은 IP별로 10분에 30번 · 하루 200번까지입니다. 값은 `src/lib/rate-limit.ts`의 `ATTEMPT_LIMITS`에 있습니다.
- IP는 `x-forwarded-for` 헤더로 알아냅니다. Vercel이 아닌 곳에 배포하면 앞단 프록시가 이 헤더를 **덮어쓰게** 설정하세요. 그러지 않으면 요청자가 IP를 꾸밀 수 있습니다.
- `RESEND_API_KEY`가 비어 있으면 메일을 보내지 않고 **개발용 메일함** `.mail-outbox/outbox.jsonl`과 서버 콘솔에 인증번호를 남깁니다. E2E 테스트도 여기서 번호를 읽습니다. 프로덕션에서는 키가 없으면 발송이 실패합니다.
- Resend 설정:
  1. https://resend.com 에 가입한 뒤 **API Keys → Create API Key**(권한: Sending access)를 누릅니다.
  2. `.env`에 `RESEND_API_KEY="re_..."`를 넣습니다.
  3. 도메인을 인증하기 전에는 `EMAIL_FROM="Allo <onboarding@resend.dev>"`를 쓰고, **Resend에 가입한 이메일로만** 메일을 받을 수 있습니다.
  4. 다른 사람에게도 보내려면 **Domains → Add Domain**에서 본인 도메인을 추가합니다. 안내에 나오는 DNS 레코드(SPF/DKIM)를 등록한 뒤 `EMAIL_FROM="Allo <no-reply@내도메인>"`으로 바꿉니다.

## 알림

- 일정마다 **알림**(시작 시각 / 10분 / 30분 / 1시간 / 하루 전)을 고를 수 있습니다. 담당자가 있으면 담당자에게, 없으면 프로젝트의 편집자 이상 전원에게, 개인 일정이면 본인에게 보냅니다.
- 할 일은 마감 전날과 당일 오전 9시(KST)에 알립니다.
- 브라우저 푸시는 `/notifications` 또는 `/settings`에서 **푸시 알림 켜기**를 누르면 됩니다. localhost 또는 HTTPS에서만 동작합니다.
- 푸시 구독은 알려진 푸시 서비스(FCM · Mozilla · Apple · WNS) 주소만 받고, 계정당 최근 20개까지 둡니다(`src/lib/push-endpoint.ts`). 테스트 알림은 사용자별로 10분에 10번 · 하루 50번까지 보낼 수 있습니다.
- 알림은 `npm run worker`(상시 실행 서버용)가 만듭니다. Vercel 같은 서버리스 환경에서는 워커 대신 [Supabase Cron이 1분마다 `GET /api/cron/reminders`를 부르게](#알림-작업-1분마다-부르기-vercel-무료-플랜) 설정합니다. **이 설정이 없으면 일정·할 일 알림이 만들어지지 않습니다.** 이 호출은 만료되고 하루가 지난 이메일 인증 기록도 지웁니다.
- 시간대는 KST(+09:00) 기준입니다. 바꾸려면 `NEXT_PUBLIC_TZ_OFFSET_MINUTES`를 설정하세요.

### 알림 작업 1분마다 부르기 (Vercel 무료 플랜)

알림은 1분 간격으로 확인해야 하고, 호출이 10분 넘게 끊기면 그사이의 일정 알림을 놓칩니다. Vercel 무료(Hobby) 플랜의 예약 기능으로는 1분마다 부를 수 없어 Supabase의 `pg_cron`(예약)과 `pg_net`(HTTP 요청)을 씁니다. Supabase에서 한 번만 설정하면 됩니다.

1. **비밀값 맞추기**: `openssl rand -hex 24`로 값을 만들어 Vercel **Settings → Environment Variables**의 `CRON_SECRET`(Production)에 넣고 **다시 배포(Redeploy)** 합니다. 환경 변수는 바꾼 뒤 새로 배포해야 적용됩니다. Sensitive로 저장한 값은 다시 볼 수 없으니, 지금 값을 모르면 새로 만드세요.
2. **확장 켜기**: Supabase **Database → Extensions**에서 `pg_cron`과 `pg_net`을 켭니다. 4번의 SQL도 꺼져 있으면 켭니다.
3. **Vault에 비밀값 넣기**: Supabase **Vault**에서 이름 `cron_secret`, 값은 1번과 **같은 값**으로 추가합니다. 화면 대신 SQL Editor로 넣어도 되지만, 값이 든 SQL은 저장하지 마세요.
   ```sql
   select vault.create_secret('<CRON_SECRET과 같은 값>', 'cron_secret');
   -- 이미 있으면 바꾸기
   select vault.update_secret((select id from vault.secrets where name = 'cron_secret'), '<새 값>');
   ```
4. **작업 등록**: [`scripts/supabase/reminders-cron.sql`](scripts/supabase/reminders-cron.sql)의 `app_url`을 운영 주소로 고쳐 SQL Editor에서 전체를 실행합니다. 다시 실행해도 작업이 겹쳐 생기지 않습니다. 고친 주소는 커밋하지 마세요.
5. **확인**: 2~3분 뒤 SQL 파일 아래쪽의 확인 쿼리를 실행합니다. `net._http_response`의 `status_code`를 봅니다.

   | 결과 | 뜻과 할 일 |
   |---|---|
   | `200` | 정상. `content`는 이번에 만든 알림 수입니다. |
   | `401`, 내용이 `Unauthorized` | 두 비밀값이 다르거나, `CRON_SECRET`을 바꾼 뒤 다시 배포하지 않았습니다. |
   | `401`, 내용이 Vercel 로그인 화면 | 배포 보호(Deployment Protection)에 막혔습니다. 미리보기 주소가 아닌 운영 도메인을 쓰세요. |
   | `307` · `308` | 다른 주소로 넘어갑니다. 넘어간 최종 주소를 `app_url`에 쓰세요. |
   | `500` | 앱 오류입니다. Vercel 로그를 확인하세요. |
   | `timed_out`이 `true` | 55초 안에 끝나지 않았습니다. Vercel 로그를 확인하세요. |

- 멈추려면 `select cron.unschedule('allo-reminders');`를 실행합니다.
- 비밀값을 바꿀 때는 Vercel(재배포 포함)과 Vault를 함께 바꿉니다. SQL 파일은 다시 실행하지 않아도 됩니다.
- 실행이 겹쳐도 같은 알림이 두 번 만들어지거나 같은 기기에 겹쳐 보내지지 않습니다.

## 테스트

```bash
npm test                 # 단위 테스트: 권한 매트릭스, 반복 일정 전개, 공휴일·대체공휴일, 연차 지급·사용 일수, 회사 초대·나가기 규칙
TEST_DATABASE_URL=postgresql://allo:allo@localhost:5433/allo npx vitest run tests/leave-company.db.test.ts   # 회사 연차 처리(기준 저장·휴무일)를 실제 DB로 확인. 로컬 DB만 되고, 주소를 주지 않으면 건너뜀
npm run build && npx playwright install chromium && npm run test:e2e   # E2E (DB가 떠 있어야 함)
npm run typecheck && npm run lint
```

- E2E 서버는 Playwright가 3000 포트에 띄웁니다. 다른 포트를 쓰려면 `E2E_PORT=3100`처럼 지정합니다. 그 포트에 이미 떠 있는 서버가 있으면 그 서버를 그대로 씁니다.
- Playwright가 띄우는 서버는 **`.env`의 값**(DB 주소 등)을 씁니다. `next start`가 먼저 읽는 `.env.production.local`·`.env.local`에 같은 이름의 값이 있어도 `.env`가 이깁니다. 실제 메일은 보내지 않습니다.
- 서버를 직접 띄우고 `E2E_BASE_URL`로 지정할 때는 이 처리가 없습니다. 위 두 파일이 있으면 `DATABASE_URL`·`DIRECT_URL`을 명령 앞에 직접 넘기고 `ALLOW_DEV_OUTBOX=true`도 함께 지정하세요. 메일 설정이 있으면 `ALLOW_DEV_OUTBOX`보다 먼저 쓰여 실제 메일이 나가므로, `GMAIL_USER= GMAIL_APP_PASSWORD= RESEND_API_KEY=`처럼 빈 값도 같이 넘겨야 합니다.

## 구조

```
prisma/schema.prisma        데이터 모델 (User, Project, ProjectMember, ProjectInvite, Event, Todo, Memo, Notification, PushSubscription, PushDelivery,
                            CompanyDay, LeavePolicy, LeaveGrant, LeaveUsage)
src/auth.ts                 Auth.js 설정 + requireUser()
src/lib/permissions.ts      역할별 권한 규칙 (순수 함수)
src/lib/authz.ts            DB 기반 권한 검사 헬퍼
src/lib/recurrence.ts       반복 규칙(RRULE) 전개/생성
src/lib/reminders.ts        알림 생성 로직 (워커와 크론 라우트가 공유)
src/lib/holidays.ts         대한민국 공휴일·대체공휴일 계산 (순수 함수)
src/lib/leave.ts            연차 지급·사용 일수 규칙 (순수 함수), src/server/leave.ts 지급 내역 맞추기·잔여 조회
src/server/actions/*        서버 액션 (생성·수정·삭제)
src/server/queries.ts       조회 쿼리, src/server/search.ts 통합 검색
src/app/(app)/*             로그인 후 화면, src/app/(auth)/* 로그인/회원가입
scripts/db.ts               Docker 없이 쓰는 로컬 Postgres
scripts/notify-worker.ts    알림 워커
scripts/supabase/           Supabase SQL Editor에서 한 번 실행하는 SQL (알림 작업 예약)
```
