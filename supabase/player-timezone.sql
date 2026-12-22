-- Strive Athlete Monitor — 선수 시간대 자동 추적 + 일정별 장소 시간대
-- 적용: Supabase SQL Editor → 전체 실행 (idempotent). 이후 player-schedule-crud.sql 의 submit_my_schedule,
--       player-week-schedule.sql 도 함께 적용해야 한다.
--
-- player_configs.config
--   timezone         지금 쓰는 활동 지역 (IANA 이름)
--   timezone_source  'manual' 이면 코치가 고정한 값. 없거나 'auto' 면 휴대폰을 따라간다
--   phone_timezone   선수 휴대폰이 마지막으로 알려준 시간대
--   phone_timezone_at 그 시각
-- match_schedule.timezone / training_plan.timezone
--   그 일정이 열리는 곳의 시간대. 날짜와 시각은 이 시간대의 현지 시각이다. null = 한국(팀 일정)

alter table public.match_schedule add column if not exists timezone text;
alter table public.training_plan  add column if not exists timezone text;

-- 이미 있는 개인 일정에는 선수의 현재 활동 지역을 채운다 (시각 숫자는 바꾸지 않음)
update public.match_schedule m set timezone = pc.config->>'timezone'
  from public.player_configs pc
 where m.timezone is null and m.owner_player_id = pc.player_id and pc.config->>'timezone' is not null;
update public.training_plan t set timezone = pc.config->>'timezone'
  from public.player_configs pc
 where t.timezone is null and t.player_id = pc.player_id and pc.config->>'timezone' is not null;

-- 선수 앱이 휴대폰 시간대를 알려준다. 로그인한 본인 것만 바꿀 수 있다.
create or replace function public.report_my_timezone(p_timezone text)
returns jsonb
language plpgsql
security definer
set search_path = public
volatile
as $$
declare
  v_player_id text;
  v_tz        text;
  v_config    jsonb;
begin
  select tm.player_id into v_player_id
    from public.team_members tm
   where tm.user_id = auth.uid() and tm.role = 'player' and tm.player_id is not null
   order by tm.created_at asc
   limit 1;
  if v_player_id is null then
    return jsonb_build_object('ok', false, 'error', 'not_a_player');
  end if;

  select z.name into v_tz from pg_catalog.pg_timezone_names z where z.name = p_timezone;
  if v_tz is null then
    return jsonb_build_object('ok', false, 'error', 'invalid_timezone');
  end if;

  insert into public.player_configs as pc (player_id, config)
  values (v_player_id, jsonb_build_object('phone_timezone', v_tz, 'phone_timezone_at', now(), 'timezone', v_tz))
  on conflict (player_id) do update
    set config = coalesce(pc.config, '{}'::jsonb)
      || jsonb_build_object('phone_timezone', v_tz, 'phone_timezone_at', now())
      || case when pc.config->>'timezone_source' = 'manual' then '{}'::jsonb
              else jsonb_build_object('timezone', v_tz) end
  returning config into v_config;

  return jsonb_build_object('ok', true, 'timezone', v_config->>'timezone');
end;
$$;

revoke all on function public.report_my_timezone(text) from public, anon;
grant execute on function public.report_my_timezone(text) to authenticated, service_role;
