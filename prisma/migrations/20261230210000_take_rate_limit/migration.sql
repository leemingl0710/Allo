-- 요청 제한을 확인하고 통과하면 기록까지 한 번의 호출로 끝낸다 (src/lib/rate-limit.ts의 takeRateLimit이 부른다).
-- rules: [{ "id": 새 기록의 id, "key": ..., "windows": [{ "ms": ..., "max": ... }] }]
-- 통과하면 모두 기록하고 행을 돌려주지 않는다. 걸리면 기록하지 않고, 걸린 rule의 순번(0부터)과 기다릴 시간(ms)을 돌려준다.
--
-- 잠금은 트랜잭션 잠금만 쓰므로 pgbouncer의 transaction 모드에서도 된다.
-- VOLATILE이어야 한다: 그래야 안쪽 SELECT가 잠금을 기다리는 동안 커밋된 기록까지 본다.
CREATE OR REPLACE FUNCTION take_rate_limit(rules jsonb, at_time timestamp(3) DEFAULT NULL)
RETURNS TABLE (rule_index integer, wait_ms integer)
LANGUAGE plpgsql
VOLATILE
AS $$
DECLARE
  rule jsonb;
  i integer := 0;
  t timestamp(3);
BEGIN
  FOR rule IN SELECT r.value FROM jsonb_array_elements(rules) WITH ORDINALITY AS r(value, n) ORDER BY r.n LOOP
    PERFORM pg_advisory_xact_lock(hashtext('rate:' || (rule->>'key')));
    t := coalesce(at_time, clock_timestamp() AT TIME ZONE 'UTC'); -- 잠금을 기다린 뒤의 시각

    -- 창마다 max번째로 최근인 기록이 창 밖으로 나가야 한 자리가 난다
    SELECT max(w.ms + round(extract(epoch FROM h."createdAt" - t) * 1000))::integer INTO wait_ms
    FROM jsonb_to_recordset(rule->'windows') AS w(ms integer, max integer)
    CROSS JOIN LATERAL (
      SELECT hit."createdAt"
      FROM "RateLimitHit" hit
      WHERE hit."key" = rule->>'key' AND hit."createdAt" > t - w.ms * interval '1 millisecond'
      ORDER BY hit."createdAt" DESC
      OFFSET w.max - 1 LIMIT 1
    ) h;

    IF wait_ms IS NOT NULL THEN
      rule_index := i;
      RETURN NEXT;
      RETURN;
    END IF;
    i := i + 1;
  END LOOP;

  INSERT INTO "RateLimitHit" ("id", "key", "createdAt")
  SELECT r.id, r.key, t FROM jsonb_to_recordset(rules) AS r(id text, key text);
END;
$$;
