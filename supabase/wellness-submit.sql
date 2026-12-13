-- Strive Athlete Monitor — 모닝 웰니스 시트 ingest RPC
-- 구글 Apps Script 가 Google Sheets 신규 row 를 이 RPC 로 전송.
-- 선수 매칭: 이름 ("김민준 (수원)" 형식 또는 "엄태성" 단독) → player_id.
-- payload.wellness_self_report = {sleep, fatigue, soreness, stress, mood, total}
-- payload.weight_kg = numeric
-- payload.wellness_source = "google_sheets_webapp"
-- 적용: Supabase SQL Editor → 전체 실행 (idempotent).

create or replace function public.submit_wellness_from_sheet(
  p_date         date,
  p_name_display text,
  p_jersey       text default null,
  p_sleep        numeric default null,
  p_fatigue      numeric default null,
  p_soreness     numeric default null,
  p_stress       numeric default null,
  p_mood         numeric default null,
  p_total        numeric default null,
  p_weight_kg    numeric default null,
  p_submitted_at timestamptz default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
volatile
as $$
declare
  v_name_full    text;  -- "김민준(수원)" 공백 제거 형태
  v_name_core    text;  -- 괄호 제거한 순수 이름
  v_origin_team  text;  -- 괄호 안 소속팀 (없으면 null)
  v_player_id    text;
  v_match_count  int;
  v_wellness     jsonb;
  v_existing     jsonb;
begin
  if p_name_display is null or trim(p_name_display) = '' then
    return jsonb_build_object('ok', false, 'error', 'name_missing');
  end if;

  -- 입력 정규화: 공백 전부 제거.
  v_name_full := regexp_replace(p_name_display, '\s+', '', 'g');

  -- "이름(팀)" 형식이면 분리, 아니면 core=full.
  if v_name_full ~ '^(.+?)\(([^)]+)\)$' then
    v_name_core   := regexp_replace(v_name_full, '^(.+?)\(([^)]+)\)$', '\1');
    v_origin_team := regexp_replace(v_name_full, '^(.+?)\(([^)]+)\)$', '\2');
  else
    v_name_core   := v_name_full;
    v_origin_team := null;
  end if;

  -- 1차: display_name 공백제거 전체 일치 ("김민준(수원)" = "김민준(수원)")
  select p.id into v_player_id
    from public.players p
   where regexp_replace(coalesce(p.display_name, ''), '\s+', '', 'g') = v_name_full
     and coalesce(p.pending_approval, false) = false
   limit 1;

  -- 2차: display_name 이 core 와 일치 (괄호 없는 unique 선수 "최은수")
  if v_player_id is null then
    select p.id into v_player_id
      from public.players p
     where regexp_replace(coalesce(p.display_name, ''), '\s+', '', 'g') = v_name_core
       and coalesce(p.pending_approval, false) = false
     limit 1;
  end if;

  -- 3차: player_configs.config.origin_team 으로 보강 매칭 (self-register 안 거친 선수)
  if v_player_id is null then
    select p.id into v_player_id
      from public.players p
      join public.player_configs pc on pc.player_id = p.id
     where regexp_replace(coalesce(p.display_name, ''), '\s+', '', 'g') = v_name_core
       and coalesce(p.pending_approval, false) = false
       and (
         v_origin_team is null
         or regexp_replace(coalesce(pc.config->>'origin_team', ''), '\s+', '', 'g') = v_origin_team
       )
     limit 1;
  end if;

  -- 4차: 이름 매칭 + origin_team 부분일치 (대소문자 무시, 공백 제거)
  --   예: 시트="수원" vs config="수원삼성 u18" → "수원" 이 포함되면 매칭
  --   예: 시트="울산HDU18" vs config="울산HDu18" → 대소문자 무시로 매칭
  if v_player_id is null and v_origin_team is not null then
    select p.id into v_player_id
      from public.players p
      join public.player_configs pc on pc.player_id = p.id
     where regexp_replace(coalesce(p.display_name, ''), '\s+', '', 'g') = v_name_core
       and coalesce(p.pending_approval, false) = false
       and (
         lower(regexp_replace(coalesce(pc.config->>'origin_team', ''), '\s+', '', 'g'))
           like '%' || lower(v_origin_team) || '%'
         or lower(v_origin_team)
           like '%' || lower(regexp_replace(coalesce(pc.config->>'origin_team', ''), '\s+', '', 'g')) || '%'
       )
     limit 1;
  end if;

  -- 5차: 이름 부분일치 (시트 이름이 display_name 의 일부 또는 그 반대)
  --   예: 시트="저스틴" ⊂ display="치마라저스틴" → 매칭
  --   예: 시트="치마라저스틴" ⊃ display="저스틴" → 매칭
  --   동명이인 방지: 결과가 정확히 1건일 때만 매칭
  if v_player_id is null then
    with cands as (
      select p.id, p.display_name
        from public.players p
       where coalesce(p.pending_approval, false) = false
         and length(v_name_core) >= 2
         and (
           regexp_replace(coalesce(p.display_name, ''), '\s+', '', 'g') like '%' || v_name_core || '%'
           or v_name_core like '%' || regexp_replace(coalesce(p.display_name, ''), '\s+', '', 'g') || '%'
         )
    )
    select id into v_player_id
      from cands
     where (select count(*) from cands) = 1
     limit 1;
  end if;

  if v_player_id is null then
    -- 동명이인 수 체크
    select count(*) into v_match_count
      from public.players p
     where regexp_replace(coalesce(p.display_name, ''), '\s+', '', 'g') = v_name_core
       and coalesce(p.pending_approval, false) = false;

    return jsonb_build_object(
      'ok', false,
      'error', case when v_match_count > 1 then 'ambiguous_name' else 'player_not_found' end,
      'name_input', p_name_display,
      'name_normalized', v_name_full,
      'name_core', v_name_core,
      'origin_team', v_origin_team,
      'candidates', v_match_count
    );
  end if;

  -- wellness_self_report 구성 — 값 있는 것만 담고 전체 NULL 이면 블록 생략.
  v_wellness := '{}'::jsonb;
  if p_sleep    is not null then v_wellness := v_wellness || jsonb_build_object('sleep', p_sleep); end if;
  if p_fatigue  is not null then v_wellness := v_wellness || jsonb_build_object('fatigue', p_fatigue); end if;
  if p_soreness is not null then v_wellness := v_wellness || jsonb_build_object('muscle_soreness', p_soreness); end if;
  if p_stress   is not null then v_wellness := v_wellness || jsonb_build_object('stress', p_stress); end if;
  if p_mood     is not null then v_wellness := v_wellness || jsonb_build_object('mood', p_mood); end if;
  if p_total    is not null then v_wellness := v_wellness || jsonb_build_object('total', p_total); end if;
  if p_jersey   is not null then v_wellness := v_wellness || jsonb_build_object('jersey_at_submit', p_jersey); end if;
  if p_submitted_at is not null then
    v_wellness := v_wellness || jsonb_build_object('submitted_at', to_char(p_submitted_at at time zone public.app_timezone(), 'YYYY-MM-DD"T"HH24:MI:SSTZH:TZM'));
  end if;
  v_wellness := v_wellness || jsonb_build_object('source', 'google_sheets_webapp');

  -- daily_inputs upsert — payload.wellness_self_report + payload.weight_kg 머지.
  select payload into v_existing
    from public.daily_inputs
   where player_id = v_player_id and date = p_date;

  if v_existing is null then
    insert into public.daily_inputs (player_id, date, payload)
    values (
      v_player_id, p_date,
      jsonb_strip_nulls(jsonb_build_object(
        'wellness_self_report', v_wellness,
        'weight_kg', p_weight_kg
      ))
    );
  else
    update public.daily_inputs
       set payload = jsonb_strip_nulls(
             v_existing
             || jsonb_build_object('wellness_self_report',
                  coalesce(v_existing->'wellness_self_report', '{}'::jsonb) || v_wellness)
             || case when p_weight_kg is null then '{}'::jsonb
                     else jsonb_build_object('weight_kg', p_weight_kg) end
           )
     where player_id = v_player_id and date = p_date;
  end if;

  return jsonb_build_object(
    'ok', true,
    'player_id', v_player_id,
    'date', to_char(p_date, 'YYYY-MM-DD'),
    'resolved_name', v_name_core,
    'resolved_origin_team', v_origin_team
  );
end;
$$;

revoke all on function public.submit_wellness_from_sheet(date, text, text, numeric, numeric, numeric, numeric, numeric, numeric, numeric, timestamptz)
  from public, anon;
-- Apps Script 가 service_role 키로 호출. authenticated 는 필요하면 추가.
grant execute on function public.submit_wellness_from_sheet(date, text, text, numeric, numeric, numeric, numeric, numeric, numeric, numeric, timestamptz)
  to service_role;

-- 사용 예 (service_role 로):
--   select public.submit_wellness_from_sheet(
--     '2026-12-07', '김민준 (수원)', '7', 8, 6, 7, 5, 8, 34, 72.3, now()
--   );
--   select public.submit_wellness_from_sheet(
--     '2026-12-07', '최은수', null, 8, 6, 5, 5, 6, 30, 83.8, now()
--   );
