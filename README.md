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

### 권한

| 역할 | 보기 | 일정·할 일·메모 편집 | 팀원 초대·역할 변경·내보내기 | 프로젝트 수정 | 프로젝트 삭제·소유권 이전 |
|---|---|---|---|---|---|
| 소유자 | ✓ | ✓ | ✓ | ✓ | ✓ |
| 관리자 | ✓ | ✓ | ✓ (소유자·관리자 제외) | ✓ | |
| 편집자 | ✓ | ✓ | | | |
| 뷰어 | ✓ | | | | |

- 프로젝트에 속하지 않은 일정·할 일·메모는 작성자 본인만 볼 수 있습니다.
- 모든 서버 액션은 `src/lib/authz.ts`의 권한 검사를 거칩니다. 규칙 자체는 `src/lib/permissions.ts`에 있습니다.
- 탈퇴하면 개인 자료는 삭제됩니다. 팀원이 있는 내 소유 프로젝트는 소유권을 넘기거나 삭제하도록 선택하게 되고, 공유 프로젝트에 남긴 자료는 팀 자료로 보존됩니다.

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

데모 계정: `demo@allo.app` / `team@allo.app` (비밀번호 `password123`)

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
   DATABASE_URL="postgresql://postgres.<ref>:<pw>@aws-0-<region>.pooler.supabase.com:6543/postgres?pgbouncer=true"
   DIRECT_URL="postgresql://postgres.<ref>:<pw>@aws-0-<region>.pooler.supabase.com:5432/postgres"
   ```
3. `npx prisma migrate deploy`를 실행합니다 (`pg_trgm` 확장도 마이그레이션이 만듭니다). 필요하면 `npm run db:seed`도 실행합니다.

나중에 개인 서버로 옮길 때는 `pg_dump`로 덤프를 떠서 복원하고 연결 문자열만 바꾸면 됩니다.

> **Supabase에서 스키마를 바꿀 때 주의:** Supabase에 기본으로 설치된 확장 기능(`pgcrypto` 등) 때문에 `prisma migrate dev`가 **DB 초기화(reset)를 제안합니다. 데이터가 모두 지워지니 동의하지 마세요.** 대신 변경분 SQL을 만들어 적용합니다.
> ```bash
> git show HEAD:prisma/schema.prisma > /tmp/old.prisma
> mkdir -p prisma/migrations/$(date +%Y%m%d%H%M%S)_변경이름
> npx prisma migrate diff --from-schema-datamodel /tmp/old.prisma --to-schema-datamodel prisma/schema.prisma --script > prisma/migrations/<방금 만든 폴더>/migration.sql
> npx prisma migrate deploy && npx prisma generate
> ```
> 스키마를 바꾼 뒤에는 `npm run dev`를 재시작하세요. 실행 중인 서버는 이전 Prisma 클라이언트를 계속 씁니다.

## 이메일 인증 (Resend)

가입은 **이메일 → 6자리 인증번호 확인 → 이름·비밀번호 입력** 순서로 진행되고, 인증해야만 계정이 만들어집니다. 설정에서 이메일을 바꿀 때도 새 주소로 인증번호를 받아야 합니다.

- 인증번호는 10분 동안 유효하고, 5번 틀리면 무효가 됩니다. 재발송은 60초 간격으로만 됩니다.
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
- 알림은 `npm run worker`(상시 실행 서버용)가 만듭니다. Vercel 같은 서버리스 환경에서는 워커 대신 1분마다 `GET /api/cron/reminders`를 `Authorization: Bearer $CRON_SECRET` 헤더와 함께 호출하게 설정하세요.
- 시간대는 KST(+09:00) 기준입니다. 바꾸려면 `NEXT_PUBLIC_TZ_OFFSET_MINUTES`를 설정하세요.

## 테스트

```bash
npm test                 # 단위 테스트: 권한 매트릭스, 반복 일정 전개
npm run build && npx playwright install chromium && npm run test:e2e   # E2E (DB가 떠 있어야 함)
npm run typecheck && npm run lint
```

## 구조

```
prisma/schema.prisma        데이터 모델 (User, Project, ProjectMember, ProjectInvite, Event, Todo, Memo, Notification, PushSubscription)
src/auth.ts                 Auth.js 설정 + requireUser()
src/lib/permissions.ts      역할별 권한 규칙 (순수 함수)
src/lib/authz.ts            DB 기반 권한 검사 헬퍼
src/lib/recurrence.ts       반복 규칙(RRULE) 전개/생성
src/lib/reminders.ts        알림 생성 로직 (워커와 크론 라우트가 공유)
src/server/actions/*        서버 액션 (생성·수정·삭제)
src/server/queries.ts       조회 쿼리, src/server/search.ts 통합 검색
src/app/(app)/*             로그인 후 화면, src/app/(auth)/* 로그인/회원가입
scripts/db.ts               Docker 없이 쓰는 로컬 Postgres
scripts/notify-worker.ts    알림 워커
```
