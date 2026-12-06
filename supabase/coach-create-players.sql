-- Strive Athlete Monitor — coach_bulk_create_players RPC
-- 코치가 GPS CSV 업로드 중 매칭 안 된 선수들을 즉시 일괄 등록.
-- pending_approval = false (코치 생성이므로 승인 불필요).
-- team_members 매핑 X — 선수 계정 로그인 없이 GPS 데이터만 들어감.
-- 적용: Supabase SQL Editor → 전체 실행 (idempotent).

create or replace function public.coach_bulk_create_players(
  p_team_id text,
  p_players jsonb  -- [{name_clean (공백제거), origin_team, csv_name, position?, jersey?}, ...]
)
returns jsonb
language plpgsql
security definer
set search_path = public
volatile
as $$
declare
  v_uid           uuid := auth.uid();
  v_coach_team    text;
  v_created       jsonb := '[]'::jsonb;
  v_player        jsonb;
  v_name          text;    -- "김민준" (공백 제거 완료, GPS CSV 원본 노림)
  v_origin        text;    -- "울산HDU18" (원 소속팀)
  v_csv_name      text;    -- CSV 원본 그대로 (예: "(수원)김 민준")
  v_pos           text;
  v_jersey        text;
  v_name_norm     text;
  v_origin_norm   text;
  v_display       text;
  v_pid           text;
  v_suffix        int;
  v_exists        boolean;
  v_team_prefix   text;
begin
  if v_uid is null then
    return jsonb_build_object('ok', false, 'error', 'not_authenticated');
  end if;

  select tm.team_id into v_coach_team
    from public.team_members tm
   where tm.user_id = v_uid and tm.role = 'coach' and tm.team_id = p_team_id
   limit 1;

  if v_coach_team is null then
    return jsonb_build_object('ok', false, 'error', 'not_coach_of_team');
  end if;

  v_team_prefix := upper(regexp_replace(p_team_id, '[^a-zA-Z0-9]+', '', 'g'));

  for v_player in select * from jsonb_array_elements(p_players)
  loop
    v_name     := trim(coalesce(v_player->>'name_clean', v_player->>'display_name', ''));
    v_origin   := trim(coalesce(v_player->>'origin_team', ''));
    v_csv_name := trim(coalesce(v_player->>'csv_name', v_player->>'display_name', ''));
    v_pos      := nullif(trim(coalesce(v_player->>'position', '')), '');
    v_jersey   := nullif(trim(coalesce(v_player->>'jersey',   '')), '');

    if v_name = '' then continue; end if;

    -- 정규화 (괄호·공백 제거)
    v_name_norm   := regexp_replace(regexp_replace(v_name,   '[()]', '', 'g'), '\s+', '', 'g');
    v_origin_norm := regexp_replace(regexp_replace(v_origin, '[()]', '', 'g'), '\s+', '', 'g');

    -- display_name: "김민준(원소속)" 또는 "김민준"
    if v_origin <> '' then
      v_display := v_name_norm || '(' || v_origin || ')';
    else
      v_display := v_name_norm;
    end if;

    -- player_id: <TEAMPREFIX>-<이름>-<원소속> (원소속 없으면 <TEAMPREFIX>-<이름>)
    v_pid := v_team_prefix || '-' || v_name_norm;
    if v_origin_norm <> '' then
      v_pid := v_pid || '-' || v_origin_norm;
    end if;

    v_suffix := 1;
    loop
      select exists(select 1 from public.players where id = v_pid) into v_exists;
      exit when not v_exists;
      v_suffix := v_suffix + 1;
      v_pid := v_team_prefix || '-' || v_name_norm;
      if v_origin_norm <> '' then v_pid := v_pid || '-' || v_origin_norm; end if;
      v_pid := v_pid || '-' || v_suffix;
    end loop;

    insert into public.players (id, display_name, team_id, position, pending_approval)
    values (v_pid, v_display, p_team_id, v_pos, false);

    insert into public.player_configs (player_id, config)
    values (v_pid, jsonb_build_object(
      'jersey',           v_jersey,
      'origin_team',      nullif(v_origin, ''),
      'csv_name',         v_csv_name,
      'coach_created_at', now(),
      'coach_created_by', v_uid::text
    ))
    on conflict (player_id) do update
      set config = public.player_configs.config || excluded.config;

    v_created := v_created || jsonb_build_array(jsonb_build_object(
      'csv_name',     v_csv_name,
      'display_name', v_display,
      'player_id',    v_pid,
      'origin_team',  nullif(v_origin, '')
    ));
  end loop;

  return jsonb_build_object(
    'ok', true,
    'team_id', p_team_id,
    'created_count', jsonb_array_length(v_created),
    'created', v_created
  );
end;
$$;

revoke all on function public.coach_bulk_create_players(text, jsonb) from public, anon;
grant execute on function public.coach_bulk_create_players(text, jsonb)
  to authenticated, service_role;

-- 사용 예 (코치 JWT 로):
--   select public.coach_bulk_create_players(
--     'fc-strive',
--     '[
--       {"display_name": "이 찬준", "position": "MF"},
--       {"display_name": "한 호담", "position": "FW"}
--     ]'::jsonb
--   );
--   → { ok: true, created_count: 2, created: [
--        {display_name: "이 찬준", player_id: "FCSTRIVE-이찬준", position: "MF"},
--        ...
--     ] }
