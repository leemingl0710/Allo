-- 알림 작업을 1분마다 부르는 Supabase Cron 설정 (Vercel 무료 플랜용)
--
-- 사용: README의 "알림 작업 1분마다 부르기"를 먼저 읽고, Vault에 cron_secret을 넣은 뒤
--       아래 app_url 한 줄만 고쳐 Supabase SQL Editor에서 전체를 실행한다.
-- * 여러 번 실행해도 된다. 같은 이름의 작업은 새 내용으로 바뀐다.
-- * Prisma 마이그레이션이 아니다. 로컬 DB에는 pg_cron·pg_net·Vault가 없고, 주소가 배포마다 다르다.
-- * CRON_SECRET 값을 이 파일이나 SQL에 직접 적지 않는다.

create extension if not exists pg_cron with schema pg_catalog;
grant usage on schema cron to postgres;
grant all privileges on all tables in schema cron to postgres;

create extension if not exists pg_net with schema extensions;

do $setup$
declare
  -- ▼▼▼ 여기만 고친다. 다른 주소로 넘어가지(redirect) 않는 운영 주소를 쓴다 ▼▼▼
  app_url text := 'https://<운영 주소>/api/cron/reminders';
  -- ▲▲▲ 예: https://example.com/api/cron/reminders ▲▲▲
begin
  if app_url !~ '^https://[A-Za-z0-9.-]+/api/cron/reminders$' then
    raise exception 'app_url을 실제 운영 주소로 고친 뒤 다시 실행하세요. 지금 값: %', app_url;
  end if;
  if not exists (select 1 from vault.decrypted_secrets where name = 'cron_secret' and decrypted_secret <> '') then
    raise exception 'Vault에 cron_secret이 없습니다. Vercel의 CRON_SECRET과 같은 값을 먼저 넣으세요.';
  end if;

  -- 비밀값은 실행할 때마다 Vault에서 읽으므로 작업 내용(cron.job)이나 실행 기록에 남지 않는다.
  -- 푸시를 보내는 데 최대 30초를 쓰므로 응답은 55초까지 기다린다 (pg_net 기본값은 2초).
  perform cron.schedule(
    'allo-reminders',
    '* * * * *',
    format(
      $job$
      select net.http_get(
        url := %L,
        headers := jsonb_build_object('Authorization', 'Bearer ' || decrypted_secret),
        timeout_milliseconds := 55000
      )
      from vault.decrypted_secrets
      where name = 'cron_secret';
      $job$,
      app_url
    )
  );

  -- 실행 기록은 저절로 지워지지 않는다(하루 1,440줄). 매일 7일이 지난 이 작업들의 기록만 지운다.
  perform cron.schedule(
    'allo-reminders-log-cleanup',
    '17 18 * * *', -- UTC. 한국 시각 오전 3시 17분
    $job$
    delete from cron.job_run_details
    where end_time < now() - interval '7 days'
      and jobid in (select jobid from cron.job where jobname in ('allo-reminders', 'allo-reminders-log-cleanup'));
    $job$
  );
end
$setup$;

-- ---------------------------------------------------------------------------
-- 확인: 2~3분 뒤 아래를 한 문장씩 골라 실행한다
-- ---------------------------------------------------------------------------

-- 1) 1분마다 실행되는지. status가 succeeded면 "요청을 보냈다"는 뜻이고, 앱의 응답은 2)에서 본다
-- select d.start_time, d.status, d.return_message
-- from cron.job_run_details d join cron.job j using (jobid)
-- where j.jobname = 'allo-reminders' order by d.start_time desc limit 10;

-- 2) 앱의 응답. status_code 200, content {"events":0,"todos":0} 같은 값이면 정상 (6시간 동안만 남는다)
-- select created, status_code, timed_out, error_msg, left(content, 200) as content
-- from net._http_response order by created desc limit 10;

-- 3) 등록된 작업
-- select jobid, jobname, schedule, active from cron.job where jobname like 'allo-%';

-- ---------------------------------------------------------------------------
-- 중지 (다시 시작하려면 이 파일을 다시 실행한다)
-- ---------------------------------------------------------------------------
-- select cron.unschedule('allo-reminders');
-- select cron.unschedule('allo-reminders-log-cleanup');
