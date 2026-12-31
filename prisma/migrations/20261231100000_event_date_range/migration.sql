-- 날짜 범위(1900~2100년, 앱 시간대) 제한이 생기기 전에 저장된 일정을 범위 안으로 옮긴다. 지우는 줄은 없다.
-- 시각은 UTC로 저장되므로 한국 시간 1900-01-01 0시 = 1899-12-31 15:00, 2101-01-01 0시 = 2100-12-31 15:00

-- 1) 연도를 두 자리로 잘못 친 단일 일정(0026년)은 2000년을 더해 월·일·요일·시각을 살린다
UPDATE "Event" SET
  "start" = "start" + interval '2000 years',
  "end" = CASE WHEN "end" < '0100-01-01' THEN "end" + interval '2000 years' ELSE GREATEST("end", "start" + interval '2000 years') END
WHERE "rrule" IS NULL AND "start" >= '0001-01-01' AND "start" < '0100-01-01';

-- 2) 나머지 1900년 이전 일정은 길이와 시각을 지키며 1900년 이후 첫 주기로 옮긴다.
--    반복 주기의 배수만큼만 옮기므로 지금 달력에 보이는 회차는 그대로이고, 제외한 회차("exdates")도 그대로 맞는다.
--    매일·매주·단일 일정은 (7일 × 간격), 매월은 (1년 × 간격)의 배수. 매월은 날짜가 어긋나지 않게 한국 시간으로 더한다
--    0~99년(한국 시간)에 시작한 매주 일정은 이 마이그레이션 전의 달력(rrule 라이브러리)이 연도를 1900년대로 읽어, 시작한 주를 다르게 셌다.
--    같은 날짜의 요일이 1900년대에서 더 뒤이면 한 주 앞에서 시작한 것처럼 보였으므로, 보이던 회차가 그대로이게 한 주 앞에서부터 옮긴다
--    끝이 이미 범위 안인 단일 일정은 시작 연도만 잘못 친 것이므로 끝을 그대로 둔다
--    날짜를 고르지 않은 매월 일정은 시작일의 날짜에 반복하므로, 2월 29일이 28일로 바뀌지 않게 그 날짜를 규칙에 적어 둔다.
--    앱이 만드는 순서(buildRrule)대로 UNTIL 앞에 넣는다
UPDATE "Event" SET "rrule" = regexp_replace("rrule", '(;UNTIL=[^;]*)?$', ';BYMONTHDAY=' || extract(day FROM "start" + interval '9 hours')::int || '\1')
WHERE "start" < '1899-12-31 15:00:00' AND "rrule" LIKE '%FREQ=MONTHLY%' AND "rrule" NOT LIKE '%BYMONTHDAY=%';

UPDATE "Event" e SET "start" = s."to",
  "end" = CASE WHEN e."rrule" IS NULL AND e."end" >= s."to" THEN e."end" ELSE s."to" + (e."end" - e."start") END
FROM (
  SELECT "id",
    CASE WHEN "rrule" LIKE '%FREQ=MONTHLY%'
      THEN "start" + interval '9 hours' + make_interval(years => (ceil((1900 - extract(year FROM "start" + interval '9 hours')) / n) * n)::int) - interval '9 hours'
      ELSE "from" + make_interval(days => (ceil(extract(epoch FROM timestamp '1899-12-31 15:00:00' - "from") / 86400 / (7 * n)) * 7 * n)::int)
    END AS "to"
  FROM (
    SELECT "id", "start", "rrule",
      CASE WHEN "rrule" LIKE '%FREQ=WEEKLY%' AND "start" + interval '9 hours' < '0100-01-01'
          AND extract(isodow FROM "start" + interval '9 hours') < extract(isodow FROM "start" + interval '9 hours' + interval '1900 years')
        THEN "start" - interval '7 days' ELSE "start" END AS "from",
      GREATEST(COALESCE(substring("rrule" FROM 'INTERVAL=([0-9]{1,3})')::int, 1), 1) AS n
    FROM "Event" WHERE "start" < '1899-12-31 15:00:00'
  ) o
) s
WHERE e."id" = s."id";

-- 3) 그래도 끝이 범위를 벗어난 일정은 2100년 말로 맞춘다
UPDATE "Event" SET
  "start" = LEAST("start", '2100-12-31 14:59:00'),
  "end" = LEAST("end", '2100-12-31 15:00:00')
WHERE "start" >= '2100-12-31 15:00:00' OR "end" > '2100-12-31 15:00:00';
