-- take_rate_limit은 앱만 부른다: 실행 권한을 소유자(앱과 마이그레이션이 쓰는 역할)로 한정한다.
REVOKE EXECUTE ON FUNCTION take_rate_limit(jsonb, timestamp) FROM PUBLIC;

-- anon · authenticated는 Supabase에만 있는 역할이라 있을 때만 거둔다
DO $$
DECLARE
  r name;
BEGIN
  FOR r IN SELECT rolname FROM pg_roles WHERE rolname IN ('anon', 'authenticated') LOOP
    EXECUTE format('REVOKE EXECUTE ON FUNCTION take_rate_limit(jsonb, timestamp) FROM %I', r);
  END LOOP;
END;
$$;
