/**
 * 데모 데이터: npm run db:seed
 *  - demo@allo.app / password123 (소유자)
 *  - team@allo.app / password123 (공유 프로젝트 편집자)
 *  - solo@allo.app / password123 (회사 없는 개인 계정: 연차 기능 없음, 공휴일만 보인다)
 *  'Allo 데모' 회사: demo가 관리자, team이 구성원. 연차는 홈 화면을 열 때 입사일과 연차 기준에 맞춰 지급된다
 */
import { PrismaClient } from "@prisma/client";
import { buildRrule } from "../src/lib/recurrence";
import { addDays, appToday, fromDateOnly, startOfAppDay } from "../src/lib/dates";
import { addMonths } from "../src/lib/leave";
import { hashPassword } from "../src/lib/password-hash";

const db = new PrismaClient();
const H = 3_600_000;

async function main() {
  const emails = ["demo@allo.app", "team@allo.app", "solo@allo.app"];
  // 다시 시드하면 데모 회사도 새로 만든다 (회사를 지우면 연차 기준 · 공유일 · 연차 내역도 함께 지워진다).
  // 데모 계정만 있는 'Allo 데모'만 지운다: 다른 사람이 속한 회사(마이그레이션으로 옮겨진 회사 등)는 건드리지 않는다
  await db.company.deleteMany({ where: { name: "Allo 데모", members: { every: { email: { in: emails } } } } });
  await db.user.deleteMany({ where: { email: { in: emails } } });
  const passwordHash = await hashPassword("password123");
  const ymd = appToday();
  const company = await db.company.create({ data: { name: "Allo 데모" } });
  const demo = await db.user.create({
    data: { email: "demo@allo.app", name: "데모", passwordHash, companyId: company.id, isCompanyAdmin: true, hireDate: fromDateOnly(addMonths(ymd, -40)) },
  });
  const team = await db.user.create({
    data: { email: "team@allo.app", name: "팀원", passwordHash, companyId: company.id, hireDate: fromDateOnly(addMonths(ymd, -5)) },
  });
  await db.user.create({ data: { email: "solo@allo.app", name: "개인", passwordHash } });
  // 연차 사용 내역: 지난달에 하루 쓴 내역
  await db.leaveUsage.create({
    data: {
      userId: demo.id,
      companyId: company.id,
      startDate: fromDateOnly(addMonths(ymd, -1)),
      endDate: fromDateOnly(addMonths(ymd, -1)),
      days: 1,
      status: "USED",
      reason: "개인 사유",
    },
  });
  await db.companyDay.create({
    data: {
      companyId: company.id,
      title: "창립기념일",
      kind: "CLOSED",
      startDate: fromDateOnly(addMonths(ymd, 1)),
      endDate: fromDateOnly(addMonths(ymd, 1)),
      createdById: demo.id,
    },
  });

  const today = startOfAppDay();
  const at = (day: number, hour: number) => new Date(addDays(today, day).getTime() + hour * H);

  const web = await db.project.create({
    data: {
      name: "웹사이트 리뉴얼",
      description: "회사 홈페이지 리뉴얼 (공유 프로젝트)",
      color: "#6366f1",
      ownerId: demo.id,
      members: { create: [{ userId: demo.id, role: "OWNER" }, { userId: team.id, role: "EDITOR" }] },
    },
  });
  const side = await db.project.create({
    data: {
      name: "사이드 프로젝트",
      description: "개인 앱 만들기",
      color: "#14b8a6",
      ownerId: demo.id,
      members: { create: { userId: demo.id, role: "OWNER" } },
    },
  });

  const design = await db.event.create({
    data: { title: "디자인 시안 확정", start: at(-3, 10), end: at(-1, 18), status: "DONE", projectId: web.id, ownerId: demo.id, assigneeId: team.id },
  });
  const dev = await db.event.create({
    data: { title: "메인 페이지 개발", start: at(-1, 10), end: at(2, 18), status: "IN_PROGRESS", projectId: web.id, ownerId: demo.id, assigneeId: demo.id, remindMinutesBefore: 60 },
  });
  await db.event.createMany({
    data: [
      { title: "QA 및 버그 수정", start: at(3, 10), end: at(5, 18), status: "QA", projectId: web.id, ownerId: demo.id },
      { title: "오픈", start: at(7, 0), end: at(8, 0), allDay: true, status: "TODO", projectId: web.id, ownerId: demo.id },
      { title: "아이디어 정리", start: at(0, 20), end: at(0, 22), status: "TODO", projectId: side.id, ownerId: demo.id, remindMinutesBefore: 10 },
      {
        title: "주간 팀 회의",
        start: at(-7, 10),
        end: at(-7, 11),
        projectId: web.id,
        ownerId: demo.id,
        rrule: buildRrule({ freq: "WEEKLY", interval: 1, weekdays: [0] }),
        remindMinutesBefore: 10,
      },
      {
        title: "헬스장",
        start: at(-14, 19),
        end: at(-14, 20),
        ownerId: demo.id,
        rrule: buildRrule({ freq: "WEEKLY", interval: 1, weekdays: [0, 2, 4] }),
      },
      {
        title: "월세 납부",
        start: at(-30, 9),
        end: at(-30, 9.5),
        ownerId: demo.id,
        rrule: buildRrule({ freq: "MONTHLY", interval: 1, monthDays: [25] }),
        remindMinutesBefore: 1440,
      },
    ],
  });

  await db.todo.createMany({
    data: [
      { title: "헤더 컴포넌트 구현", projectId: web.id, createdById: demo.id, dueDate: today, priority: "HIGH", eventId: dev.id, order: 1 },
      { title: "반응형 레이아웃 점검", projectId: web.id, createdById: demo.id, dueDate: addDays(today, 2), assigneeId: team.id, order: 2 },
      { title: "디자인 피드백 반영", projectId: web.id, createdById: team.id, dueDate: addDays(today, -1), priority: "HIGH", order: 3 },
      { title: "시안 공유", projectId: web.id, createdById: demo.id, done: true, doneAt: new Date(), eventId: design.id, order: 4 },
      { title: "기술 스택 정하기", projectId: side.id, createdById: demo.id, dueDate: addDays(today, 1), order: 1 },
      { title: "장보기", createdById: demo.id, dueDate: today, priority: "LOW", order: 1 },
      { title: "책 반납", createdById: demo.id, order: 2 },
    ],
  });

  await db.memo.createMany({
    data: [
      { title: "자주 쓰는 링크", kind: "LINK", pinned: true, ownerId: demo.id, content: "피그마: https://figma.com\n사내 위키: https://example.com/wiki" },
      { title: "메인 페이지 작업 노트", kind: "WORKLOG", ownerId: demo.id, projectId: web.id, eventId: dev.id, content: "- 히어로 섹션 애니메이션은 CSS로\n- 이미지 최적화 필요" },
      { title: "디자인 단계 회고", kind: "RETRO", ownerId: team.id, projectId: web.id, eventId: design.id, content: "좋았던 점: 빠른 피드백\n아쉬운 점: 일정 산정" },
      { title: "앱 아이디어", kind: "NOTE", ownerId: demo.id, projectId: side.id, content: "습관 추적 + 달력 연동" },
      { title: "읽을 책 목록", kind: "NOTE", ownerId: demo.id, content: "클린 코드, 리팩터링 2판" },
    ],
  });

  console.log("시드 완료: demo@allo.app(Allo 데모 관리자) / team@allo.app(구성원) / solo@allo.app(개인) — 비밀번호 password123");
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(() => db.$disconnect());
