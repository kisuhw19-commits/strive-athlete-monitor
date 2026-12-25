-- Strive Athlete Monitor — Text-to-SQL Fallback 가드 함수
-- 적용 전제: schema.sql + rls.sql + rpc.sql + ai-rpc.sql 적용 완료
-- 설계: agents/ai-query-architecture.md — Phase 7-2차-γ Text-to-SQL fallback
--
-- 안전 설계:
--   • security invoker — 호출자 role 로 실행 → RLS 그대로 적용
--   • 8중 가드 — 입력 검증 + 쿼리 파싱 + 실행 timeout + row cap
--   • 에러 catch — 모든 예외를 {error, message} jsonb 로 포장 (SQL injection 신호 흘림 차단)
-- =========================================================================

create or replace function public.exec_readonly_sql(p_sql text)
returns jsonb
language plpgsql
security invoker
as $$
declare
  v_normalized text;
  v_wrapped text;
  v_result jsonb;
begin
  -- Guard 1: non-empty
  if p_sql is null then
    return jsonb_build_object('error', 'empty_query', 'message', 'SQL is null');
  end if;
  -- Postgres trim() 은 공백만 제거하므로 regexp 로 newline/tab 포함 whitespace 모두 제거
  v_normalized := regexp_replace(p_sql, '^\s+|\s+$', '', 'g');
  if length(v_normalized) = 0 then
    return jsonb_build_object('error', 'empty_query', 'message', 'SQL is empty');
  end if;

  -- Guard 2: length cap
  if length(v_normalized) > 2000 then
    return jsonb_build_object(
      'error', 'query_too_long',
      'message', format('max 2000 chars (got %s)', length(v_normalized))
    );
  end if;

  -- Guard 3: must start with SELECT or WITH (CTE)
  if not v_normalized ~* '^(select|with)\s' then
    return jsonb_build_object(
      'error', 'only_select_allowed',
      'message', 'SQL must start with SELECT or WITH'
    );
  end if;

  -- Guard 4: single statement (세미콜론 1개 이하, 마지막에만 허용)
  -- 마지막 세미콜론 + 뒤쪽 whitespace 제거 → 그 결과물에 세미콜론이 남아 있으면 다중 문
  v_normalized := regexp_replace(v_normalized, ';\s*$', '');
  if position(';' in v_normalized) > 0 then
    return jsonb_build_object(
      'error', 'multiple_statements',
      'message', 'multiple statements not allowed'
    );
  end if;

  -- Guard 5: forbidden keywords (DDL/DML/EXECUTE 등)
  if v_normalized ~* '\m(insert|update|delete|drop|truncate|create|alter|grant|revoke|copy|vacuum|analyze|execute|call|do|listen|notify|lock|reindex|cluster|comment|security|definer)\M' then
    return jsonb_build_object(
      'error', 'forbidden_keyword',
      'message', 'DDL/DML/EXECUTE 키워드 포함 — SELECT 만 허용'
    );
  end if;

  -- Guard 6: forbidden schemas/system objects
  if v_normalized ~* '\m(pg_catalog|information_schema|pg_sleep|pg_read_file|pg_ls_dir|current_setting|set_config)\M' then
    return jsonb_build_object(
      'error', 'forbidden_schema',
      'message', 'system schemas/functions 접근 금지'
    );
  end if;
  -- 진단명과 의무 메모는 AI 에 전달하지 않는다
  if v_normalized ~* '(injury_private|injury_notes|get_player_medical)' then
    return jsonb_build_object(
      'error', 'forbidden_schema',
      'message', '진단명과 의무 메모는 조회할 수 없습니다'
    );
  end if;
  if v_normalized ~* '\mauth\.' then
    return jsonb_build_object(
      'error', 'forbidden_schema',
      'message', 'auth 스키마 접근 금지'
    );
  end if;

  -- Guard 7: row limit wrapping (명시 LIMIT 없으면 1000 cap)
  if v_normalized !~* '\mlimit\s+\d' then
    v_wrapped := 'select * from (' || v_normalized || ') _wrap_ limit 1000';
  else
    v_wrapped := v_normalized;
  end if;

  -- Guard 8: statement timeout (현 트랜잭션 scope)
  set local statement_timeout = '3s';

  -- 실행 + 결과 jsonb 로 집계
  execute 'select coalesce(jsonb_agg(row_to_json(_r)), ''[]''::jsonb) from (' || v_wrapped || ') _r'
    into v_result;

  return jsonb_build_object(
    'ok', true,
    'rows', v_result,
    'row_count', jsonb_array_length(v_result)
  );

exception
  when query_canceled then
    return jsonb_build_object(
      'error', 'query_timeout',
      'message', 'query exceeded 3s timeout'
    );
  when insufficient_privilege then
    return jsonb_build_object(
      'error', 'rls_denied',
      'message', 'row-level security denied access'
    );
  when others then
    return jsonb_build_object(
      'error', 'sql_error',
      'message', SQLERRM,
      'sqlstate', SQLSTATE
    );
end;
$$;

-- =========================================================================
-- 권한: service_role (서버 pipeline) + authenticated (JWT 로 로그인한 사용자)
-- anon 은 접근 불가 (익명 트래픽으로부터 분리)
-- =========================================================================
revoke all on function public.exec_readonly_sql(text) from public;
grant execute on function public.exec_readonly_sql(text) to authenticated, service_role;

-- =========================================================================
-- 검증 쿼리
-- =========================================================================
-- 성공 케이스:
--   select public.exec_readonly_sql('select player_id, date, srpe_au from daily_inputs where player_id = ''A-Minjun'' order by date desc limit 5');
--   select public.exec_readonly_sql('with d as (select date, (payload->''external_load''->>''total_distance_m'')::numeric as dist from daily_inputs where player_id = ''A-Minjun'') select avg(dist), stddev(dist) from d');
--
-- 거부 케이스:
--   select public.exec_readonly_sql('insert into players values (''X-Hacker'', ''해커'', ''fc'', ''MF'')');
--     → {"error":"forbidden_keyword"}
--   select public.exec_readonly_sql('select * from auth.users');
--     → {"error":"forbidden_schema"}
--   select public.exec_readonly_sql('select 1; drop table players');
--     → {"error":"multiple_statements"}
--   select public.exec_readonly_sql(repeat('select 1 ', 500));
--     → {"error":"query_too_long"}
