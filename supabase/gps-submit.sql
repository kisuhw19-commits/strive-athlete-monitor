-- Strive Athlete Monitor — submit_gps_session RPC (코치 전용)
-- 코치가 모바일 앱에서 GPS CSV 업로드 → 선수별 호출.
-- payload.gps 블록 upsert + session_type 유지.
-- 적용: Supabase SQL Editor → 전체 실행 (idempotent).

create or replace function public.submit_gps_session(
  p_player_id    text,
  p_date         date,
  p_session_type text,
  p_gps          jsonb,
  p_note         text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
volatile
as $$
declare
  v_uid         uuid := auth.uid();
  v_coach_team  text;
  v_player_team text;
  v_existing    jsonb;
begin
  if v_uid is null then
    return jsonb_build_object('ok', false, 'error', 'not_authenticated');
  end if;

  -- 코치 역할 + team_id 확인
  select tm.team_id into v_coach_team
    from public.team_members tm
   where tm.user_id = v_uid and tm.role = 'coach'
   limit 1;

  if v_coach_team is null then
    return jsonb_build_object('ok', false, 'error', 'not_coach');
  end if;

  -- 선수가 같은 팀인지
  select p.team_id into v_player_team
    from public.players p
   where p.id = p_player_id
     and coalesce(p.pending_approval, false) = false;

  if v_player_team is null then
    return jsonb_build_object('ok', false, 'error', 'player_not_found');
  end if;

  if v_player_team <> v_coach_team then
    return jsonb_build_object('ok', false, 'error', 'wrong_team');
  end if;

  -- 세션 타입 whitelist
  if p_session_type not in ('training', 'match', 'return_training', 'other') then
    return jsonb_build_object('ok', false, 'error', 'invalid_session_type');
  end if;

  -- daily_inputs upsert — payload.gps 및 payload.session 블록 merge
  select payload into v_existing
    from public.daily_inputs
   where player_id = p_player_id and date = p_date;

  if v_existing is null then
    insert into public.daily_inputs (player_id, date, payload)
    values (
      p_player_id, p_date,
      jsonb_build_object(
        'gps', p_gps,
        'session', jsonb_build_object(
          'session_type', p_session_type,
          'note', p_note
        )
      )
    );
  else
    update public.daily_inputs
       set payload = v_existing
         || jsonb_build_object('gps', p_gps)
         || jsonb_build_object(
              'session',
              coalesce(v_existing->'session', '{}'::jsonb)
                || jsonb_build_object('session_type', p_session_type)
                || case when p_note is null then '{}'::jsonb
                        else jsonb_build_object('note', p_note) end
            )
     where player_id = p_player_id and date = p_date;
  end if;

  return jsonb_build_object(
    'ok', true,
    'player_id', p_player_id,
    'date', to_char(p_date, 'YYYY-MM-DD'),
    'session_type', p_session_type
  );
end;
$$;

revoke all on function public.submit_gps_session(text, date, text, jsonb, text) from public, anon;
grant execute on function public.submit_gps_session(text, date, text, jsonb, text)
  to authenticated, service_role;

-- 사용 예 (코치 JWT 로):
--   select public.submit_gps_session(
--     'FCSTRIVE-SunghwanKim',
--     '2026-12-06',
--     'training',
--     '{"source":"catapult_openfield","total_distance_m":5376}'::jsonb,
--     '오전 훈련 세션'
--   );
