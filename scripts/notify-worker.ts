/**
 * 알림 워커: 1분마다 일정 알림 / 할 일 마감 알림을 만들고 브라우저 푸시를 보낸다.
 * 사용: npm run worker
 */
import cron from "node-cron";
import { runReminders } from "@/lib/reminders";

let running = false;
async function tick() {
  if (running) return;
  running = true;
  try {
    const r = await runReminders();
    if (r.events || r.todos) console.log(new Date().toISOString(), "sent", r);
  } catch (e) {
    console.error("reminder failed", e);
  } finally {
    running = false;
  }
}

console.log("Allo 알림 워커 시작 (1분 간격)");
tick();
cron.schedule("* * * * *", tick);
