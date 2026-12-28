-- Strive Athlete Monitor — 체성분 입력 RPC (선수 전용)
-- 적용: Supabase SQL Editor → 전체 실행 (idempotent; drop → create).
-- 간헐적 입력 (Inbody 측정 등). payload.body_composition 에 저장.

drop function if exists public.submit_my_body_composition(date, numeric, numeric, numeric, numeric, numeric, text);

create function public.submit_my_body_composition(
  p_date                 date,
  p_weight_kg            numeric default null,
  p_height_cm            numeric default null,
  p_fat_mass_kg          numeric default null,
  p_fat_pct              numeric default null,
  p_skeletal_muscle_kg   numeric default null,
  p_note                 text    default null
)
returns jsonb
language plpgsql
security invoker
as $$
declare
  v_player_id text;
  v_existing  jsonb;
  v_body      jsonb;
  v_merged    jsonb;
begin
  v_player_id := public.get_my_player_id();
  if v_player_id is null then
    return jsonb_build_object('ok', false, 'error', 'not_a_player',
      'message', '로그인한 계정에 연결된 선수 ID가 없습니다.');
  end if;

  v_body := '{}'::jsonb;
  if p_weight_kg          is not null then v_body := v_body || jsonb_build_object('weight_kg', p_weight_kg); end if;
  if p_height_cm          is not null then v_body := v_body || jsonb_build_object('height_cm', p_height_cm); end if;
  if p_fat_mass_kg        is not null then v_body := v_body || jsonb_build_object('fat_mass_kg', p_fat_mass_kg); end if;
  if p_fat_pct            is not null then v_body := v_body || jsonb_build_object('fat_pct', p_fat_pct); end if;
  if p_skeletal_muscle_kg is not null then v_body := v_body || jsonb_build_object('skeletal_muscle_kg', p_skeletal_muscle_kg); end if;
  if p_note is not null and trim(p_note) <> '' then
    v_body := v_body || jsonb_build_object('note', trim(p_note));
  end if;
  v_body := v_body || jsonb_build_object('submitted_at', now());

  select payload into v_existing
    from public.daily_inputs
   where player_id = v_player_id and date = p_date;

  v_merged := coalesce(v_existing, '{}'::jsonb)
           || jsonb_build_object('body_composition', v_body);
  -- 체중은 top-level weight_kg 도 업데이트 (wellness 기존 경로와 공유)
  if p_weight_kg is not null then
    v_merged := v_merged || jsonb_build_object('weight_kg', p_weight_kg);
  end if;

  if v_existing is null then
    insert into public.daily_inputs (player_id, date, payload)
    values (v_player_id, p_date, v_merged);
  else
    update public.daily_inputs
       set payload = v_merged, submitted_at = now()
     where player_id = v_player_id and date = p_date;
  end if;

  return jsonb_build_object(
    'ok',         true,
    'player_id',  v_player_id,
    'date',       to_char(p_date, 'YYYY-MM-DD'),
    'fields',     (select jsonb_agg(k) from jsonb_object_keys(v_body) k)
  );
exception
  when others then
    return jsonb_build_object('ok', false, 'error', 'db_error',
      'message', SQLERRM, 'sqlstate', SQLSTATE);
end;
$$;

revoke all on function public.submit_my_body_composition(date, numeric, numeric, numeric, numeric, numeric, text) from public, anon;
grant execute on function public.submit_my_body_composition(date, numeric, numeric, numeric, numeric, numeric, text)
  to authenticated, service_role;

-- =========================================================================
-- 최근 N개 체성분 이력 조회 (선수 본인)
-- =========================================================================
drop function if exists public.get_my_body_composition_history(integer);

create function public.get_my_body_composition_history(p_limit integer default 20)
returns jsonb
language plpgsql
security invoker
stable
as $$
declare
  v_player_id text;
  v_result jsonb;
begin
  v_player_id := public.get_my_player_id();
  if v_player_id is null then
    return jsonb_build_object('ok', false, 'error', 'not_a_player');
  end if;

  select jsonb_build_object(
    'ok',      true,
    'entries', coalesce(jsonb_agg(
      jsonb_build_object(
        'date',               to_char(di.date, 'YYYY-MM-DD'),
        'weight_kg',          (di.payload->'body_composition'->>'weight_kg')::numeric,
        'height_cm',          (di.payload->'body_composition'->>'height_cm')::numeric,
        'fat_mass_kg',        (di.payload->'body_composition'->>'fat_mass_kg')::numeric,
        'fat_pct',            (di.payload->'body_composition'->>'fat_pct')::numeric,
        'skeletal_muscle_kg', (di.payload->'body_composition'->>'skeletal_muscle_kg')::numeric,
        'note',               di.payload->'body_composition'->>'note',
        'submitted_at',       di.payload->'body_composition'->>'submitted_at'
      ) order by di.date desc
    ), '[]'::jsonb)
  ) into v_result
  from (select date, payload from public.daily_inputs
         where player_id = v_player_id and payload->'body_composition' is not null
         order by date desc limit greatest(p_limit, 1)) di;

  return v_result;
end;
$$;

revoke all on function public.get_my_body_composition_history(integer) from public, anon;
grant execute on function public.get_my_body_composition_history(integer) to authenticated, service_role;

-- 사용 예 (선수 JWT 로)
--   select public.submit_my_body_composition(current_date, 72.3, 175.5, 11.2, 15.5, 33.5, '아침 측정');
--   select public.get_my_body_composition_history(10);
