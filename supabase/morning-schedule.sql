-- Strive Athlete Monitor — 아침 자동 수집 예약 (Supabase SQL Editor 에서 전체 실행)
--
-- GitHub 예약은 수 시간씩 늦어 코치의 오전 9시 확인에 맞출 수 없어 DB 예약(pg_cron)으로 옮긴다.
-- 5분마다 선수별 현지 시각을 보고, 정해진 시각이 된 선수만 Edge Function 에 넘긴다.
--   WHOOP       07:00 07:30 07:55 08:30 08:55 09:30 10:00 11:00 — 그날 회복·수면이 들어오면 건너뜀
--               12:00 — 항상 한 번 더 (다시 잠든 날의 최종 값, 빠진 날 보충)
--               15:00·18:00·21:00 — 항상 (당일 훈련의 활동별 심박 구간, session-heart-rate.sql)
--               선수가 세션(RPE)을 입력한 직후 — 한 번 가져오고, 그 시간대 운동이 아직 없으면 10·30·60분 뒤 다시
--   휴대폰 깨우기 07:30 08:00 08:30 — 그날 워치 수면이 들어오면 건너뜀
--   미입력 알림  한국 08:20 (선수 현지가 07:30 전이면 07:30까지 기다림) — 하루 한 번,
--               morning_reminder_teams 에 넣은 팀에서 오늘 웰니스를 답하지 않은 선수만
--
-- 비밀값은 DB 가 스스로 만들어 Vault 에 보관한다. 이 파일·코드·화면 어디에도 나오지 않는다.
-- 적용 순서: 이 SQL → whoop-daily-pull, morning-sync-push 배포 (config.toml 의 verify_jwt=false 와 함께)

create extension if not exists pg_cron;
create extension if not exists pg_net;

-- 1) 예약 호출 전용 비밀값 (있으면 그대로 둔다)
do $$
begin
  if not exists (select 1 from vault.secrets where name = 'strive_cron_secret') then
    perform vault.create_secret(
      replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', ''),
      'strive_cron_secret', '아침 자동 수집 예약 전용');
  end if;
end $$;

-- 2) Edge Function 이 호출자를 확인할 때 사용. 맞는지 여부만 답하고 값은 돌려주지 않는다.
create or replace function public.verify_cron_secret(p_secret text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from vault.decrypted_secrets s
     where s.name = 'strive_cron_secret' and s.decrypted_secret = p_secret
  );
$$;
revoke all on function public.verify_cron_secret(text) from public, anon, authenticated;
grant execute on function public.verify_cron_secret(text) to service_role;

-- 3) WHOOP 값만 합쳐서 저장 — 같은 순간 선수가 저장한 웰니스를 덮어쓰지 않는다.
create or replace function public.merge_whoop_day(p_player_id text, p_date date, p_whoop jsonb)
returns void
language sql
volatile
security definer
set search_path = ''
as $$
  insert into public.daily_inputs as di (player_id, date, payload)
  values (p_player_id, p_date, jsonb_build_object('whoop', p_whoop))
  on conflict (player_id, date) do update
    set payload = coalesce(di.payload, '{}'::jsonb)
      || jsonb_build_object('whoop', coalesce(di.payload->'whoop', '{}'::jsonb) || (excluded.payload->'whoop'));
$$;
revoke all on function public.merge_whoop_day(text, date, jsonb) from public, anon, authenticated;
grant execute on function public.merge_whoop_day(text, date, jsonb) to service_role;

-- 4) 실행 기록 — 같은 시각에 두 번 부르지 않게 하고, 언제 돌았는지 확인할 때 본다 (14일 보관)
create table if not exists public.morning_job_runs (
  job        text        not null check (job in ('whoop', 'wake', 'remind')),
  player_id  text        not null references public.players(id) on delete cascade,
  slot_at    timestamptz not null,
  request_id bigint,
  created_at timestamptz not null default now(),
  primary key (job, player_id, slot_at)
);
alter table public.morning_job_runs enable row level security;
revoke all on public.morning_job_runs from public, anon, authenticated;
alter table public.morning_job_runs drop constraint if exists morning_job_runs_job_check;
alter table public.morning_job_runs add constraint morning_job_runs_job_check check (job in ('whoop', 'wake', 'remind'));

-- 미입력 알림을 받을 팀. 화면에 뜨는 알림이라 켠 팀에만 보낸다 (소집이 끝난 팀 선수에게 가지 않도록)
create table if not exists public.morning_reminder_teams (
  team_id    text        primary key,
  created_at timestamptz not null default now()
);
alter table public.morning_reminder_teams enable row level security;
revoke all on public.morning_reminder_teams from public, anon, authenticated;
insert into public.morning_reminder_teams (team_id) values ('personal') on conflict do nothing;

-- 5) 5분마다 실행되는 본체
create or replace function public.run_morning_jobs(p_now timestamptz default now())
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  c_base   constant text := 'https://zxmminqdsmyoafpudtqr.supabase.co/functions/v1/';
  v_secret text;
  v_job    text;
  v_ids    text[];
  v_req    bigint;
  v_out    jsonb := '{}'::jsonb;
begin
  select s.decrypted_secret into v_secret
    from vault.decrypted_secrets s where s.name = 'strive_cron_secret';
  if v_secret is null then raise exception 'strive_cron_secret 없음'; end if;

  foreach v_job in array array['whoop', 'wake', 'remind'] loop
    with who as (
      select w.player_id from public.whoop_connections w where v_job = 'whoop'
      union
      select d.player_id from public.device_tokens d
       where v_job in ('wake', 'remind') and d.player_id is not null and d.token is not null
    ), zoned as (
      select p.id as player_id, coalesce(z.name, public.app_timezone()) as tz
        from who
        join public.players p on p.id = who.player_id and not coalesce(p.pending_approval, false)
         and (v_job <> 'remind' or p.team_id in (select r.team_id from public.morning_reminder_teams r))
        left join public.player_configs c on c.player_id = p.id
        left join pg_catalog.pg_timezone_names z on z.name = c.config->>'timezone'
    ), local as (
      select player_id, tz, (p_now at time zone tz) as t from zoned
    ), due as (
      select l.player_id, s.slot, ((l.t::date + s.slot) at time zone l.tz) as slot_at,
             -- WHOOP 은 선수 현지 날짜, 워치 앱은 한국 날짜로 저장한다
             case when v_job = 'whoop' then l.t::date
                  else (p_now at time zone public.app_timezone())::date end as day
        from local l
        cross join lateral unnest(case when v_job = 'whoop'
          then array['07:00','07:30','07:55','08:30','08:55','09:30','10:00','11:00','12:00','15:00','18:00','21:00']::time[]
          else array['07:30','08:00','08:30']::time[] end) as s(slot)
       where v_job <> 'remind'
         and l.t >= l.t::date + s.slot and l.t < l.t::date + s.slot + interval '10 minutes'
      union all
      select q.player_id, null, q.slot_at, q.day
        from (select l.player_id, k.day,
                     greatest((k.day + time '08:20') at time zone public.app_timezone(),
                              (k.day + time '07:30') at time zone l.tz) as slot_at
                from local l
                cross join (select (p_now at time zone public.app_timezone())::date as day) k) q
       where v_job = 'remind' and p_now >= q.slot_at and p_now < q.slot_at + interval '10 minutes'
    ), typed as (
      -- 선수가 넣은 세션과 입력 시각. 시각이 깨진 값이면 건너뛴다 (한 명 때문에 전체 예약이 멈추지 않게)
      select l.player_id, i.date as day, nullif(e.x->>'period', '') as period,
             case when pg_catalog.pg_input_is_valid(e.x->>'submitted_at', 'timestamptz')
                  then (e.x->>'submitted_at')::timestamptz end as at
        from local l
        join public.daily_inputs i on i.player_id = l.player_id and i.date between l.t::date - 2 and l.t::date + 1
        cross join lateral jsonb_array_elements(case when jsonb_typeof(i.payload->'rpe_sessions') = 'array'
          then i.payload->'rpe_sessions' else '[]'::jsonb end) as e(x)
       where v_job = 'whoop' and e.x->>'rpe' is not null
    ), after_session as (
      select t.player_id, t.at + make_interval(mins => w.m) as slot_at
        from typed t
        cross join lateral unnest(array[0, 10, 30, 60]) as w(m)
       where p_now >= t.at + make_interval(mins => w.m)
         and p_now < t.at + make_interval(mins => w.m + 10)
         -- 처음 한 번은 항상, 그 뒤에는 그 시간대 운동이 아직 없을 때만. 걷기 등은 session-hr.js 의 NOT_TRAINING 과 같게
         and (w.m = 0 or not exists (
           select 1 from public.session_heart_rates h
            where h.player_id = t.player_id and h.source = 'whoop' and h.date = t.day
              and (t.period is null or h.period = t.period)
              and lower(coalesce(h.sport, '')) not in ('walking', 'dog walking', 'commuting', 'stroller walking', 'sauna',
                   'ice bath', 'massage therapy', 'meditation', 'gaming', 'driving')))
    ), need as (
      select d.player_id, d.slot_at
        from due d
        left join public.daily_inputs i on i.player_id = d.player_id and i.date = d.day
       where (v_job = 'whoop' and (d.slot >= '12:00'
                or i.payload->'whoop'->>'recovery_score' is null
                or i.payload->'whoop'->>'sleep_hours' is null))
          or (v_job = 'wake' and i.payload->'apple_health'->>'sleep_hours' is null
                             and i.payload->'samsung_health'->>'sleep_hours' is null)
          or (v_job = 'remind' and coalesce(i.payload->'wellness_self_report', 'null'::jsonb) in ('null'::jsonb, '{}'::jsonb))
      union
      select player_id, slot_at from after_session
    ), ins as (
      insert into public.morning_job_runs (job, player_id, slot_at)
      select v_job, player_id, slot_at from need
      on conflict do nothing
      returning player_id
    )
    select array_agg(distinct player_id) into v_ids from ins;

    if v_ids is not null then
      v_req := net.http_post(
        url := c_base || case v_job when 'whoop' then 'whoop-daily-pull' else 'morning-sync-push' end,
        body := jsonb_build_object('player_ids', to_jsonb(v_ids), 'days', 3, 'kind', v_job),
        headers := jsonb_build_object('Content-Type', 'application/json', 'x-cron-secret', v_secret),
        timeout_milliseconds := 60000
      );
      update public.morning_job_runs r set request_id = v_req
       where r.job = v_job and r.player_id = any(v_ids) and r.request_id is null;
    end if;
    v_out := v_out || jsonb_build_object(v_job, coalesce(cardinality(v_ids), 0));
  end loop;

  delete from public.morning_job_runs r where r.slot_at < p_now - interval '14 days';
  return v_out;
end;
$$;
revoke all on function public.run_morning_jobs(timestamptz) from public, anon, authenticated;

-- 6) 예약 등록 (같은 이름이면 덮어씀)
select cron.schedule('strive-morning-jobs', '*/5 * * * *', 'select public.run_morning_jobs()');

select '적용 완료' as 결과, jobname as 예약, schedule as 주기, active as 켜짐
  from cron.job where jobname = 'strive-morning-jobs';

-- ─────────────────────────────────────────────
-- 확인용 (필요할 때 한 줄씩)
--   최근 실행:   select r.job, r.slot_at at time zone 'Asia/Seoul' as 한국시각, h.status_code, h.content
--                  from public.morning_job_runs r left join net._http_response h on h.id = r.request_id
--                 order by r.slot_at desc limit 20;
--   알림 팀 켜기/끄기: insert into public.morning_reminder_teams (team_id) values ('팀ID');
--                     delete from public.morning_reminder_teams where team_id = '팀ID';
--   잠시 끄기:   select cron.unschedule('strive-morning-jobs');
