-- take_rate_limit의 잠금 대기 상한(15초)을 모든 DB에 맞춘다.
-- 상한이 없던 때의 20261230210000_take_rate_limit을 이미 적용한 DB에도 들어가고, 이미 있는 DB에서는 바뀌는 것이 없다.
ALTER FUNCTION take_rate_limit(jsonb, timestamp) SET lock_timeout = '15s';
