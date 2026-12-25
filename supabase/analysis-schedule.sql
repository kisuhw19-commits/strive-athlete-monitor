-- Strive Athlete Monitor — 자동 분석 예약 (Supabase SQL Editor 에서 전체 실행)
--
-- 5분마다 어제·오늘 기록이 바뀐 선수를 찾아 분석 함수(run-daily-analysis)에 넘긴다.
-- 웰니스·WHOOP·워치·GPS 가 들어오면 5분 안팎으로 분석과 처방이 새로 계산된다.
-- 실행 시각은 매시 2·7·12…분 — WHOOP 수집(…55·00분) 바로 뒤에 돌도록 2분 늦춘다.
--
-- 전제: morning-schedule.sql (strive_cron_secret, verify_cron_secret), injury-status.sql 적용, run-daily-analysis 배포

create table if not exists public.analysis_state (
  player_id   text primary key references public.players(id) on delete cascade,
  queued_hash text,
  queued_at   timestamptz,
  tries       int not null default 0,
  done_hash   text,
  done_at     timestamptz,
  request_id  bigint
);
alter table public.analysis_state enable row level security;
revoke all on public.analysis_state from public, anon, authenticated;

create or replace function public.mark_analysis_done(p_player_id text, p_hash text)
returns void
language sql
volatile
security definer
set search_path = ''
as $$
  update public.analysis_state set done_hash = p_hash, done_at = now() where player_id = p_player_id;
$$;
revoke all on function public.mark_analysis_done(text, text) from public, anon, authenticated;
grant execute on function public.mark_analysis_done(text, text) to service_role;

create or replace function public.queue_changed_analysis(p_now timestamptz default now())
returns int
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  c_url    constant text := 'https://zxmminqdsmyoafpudtqr.supabase.co/functions/v1/run-daily-analysis';
  c_chunk  constant int := 10;   -- 한 번에 보낼 선수 수
  v_day    date := (p_now at time zone public.app_timezone())::date;
  v_secret text;
  v_items  jsonb;
  v_req    bigint;
  v_total  int := 0;
begin
  select s.decrypted_secret into v_secret
    from vault.decrypted_secrets s where s.name = 'strive_cron_secret';
  if v_secret is null then raise exception 'strive_cron_secret 없음'; end if;

  for v_items in
    with cur as (
      select i.player_id,
             -- 앱을 열 때마다 바뀌는 전송 시각은 빼고 비교한다
             md5(v_day::text || string_agg(
               concat_ws('|', i.date, (i.payload #- '{apple_health,recorded_at}' #- '{samsung_health,recorded_at}')::text,
                         i.injury_reported, i.nordic_imbalance_pct, i.is_test_day), '~' order by i.date)
               -- 통증을 분류하거나 부상 단계를 바꾸면 입력이 그대로여도 다시 분석한다
               || coalesce((select max(c.cleared_at)::text from public.injury_clearances c where c.player_id = i.player_id), '')
               || coalesce((select string_agg(r.id::text, ',' order by r.id) from public.pain_reviews r where r.player_id = i.player_id), '')
               || coalesce((select string_agg(concat_ws(':', j.id, j.voided, j.closed_on, (select count(*) from public.injury_stage_log l where l.injury_id = j.id)), ',' order by j.id)
                              from public.injuries j where j.player_id = i.player_id), '')) as hash
        from public.daily_inputs i
        join public.players p on p.id = i.player_id and not coalesce(p.pending_approval, false)
       where i.date between v_day - 1 and v_day
       group by i.player_id
    ), due as (
      select c.player_id, c.hash, row_number() over (order by c.player_id) - 1 as n
        from cur c
        left join public.analysis_state s on s.player_id = c.player_id
       where s.done_hash is distinct from c.hash
         and (s.queued_hash is distinct from c.hash
              or (s.tries < 5 and s.queued_at < p_now - interval '9 minutes'))
    )
    select jsonb_agg(jsonb_build_object('player_id', player_id, 'hash', hash)) from due group by n / c_chunk
  loop
    v_req := net.http_post(
      url := c_url,
      body := jsonb_build_object('day', v_day, 'items', v_items),
      headers := jsonb_build_object('Content-Type', 'application/json', 'x-cron-secret', v_secret),
      timeout_milliseconds := 120000
    );
    insert into public.analysis_state as s (player_id, queued_hash, queued_at, tries, request_id)
    select x->>'player_id', x->>'hash', p_now, 1, v_req from jsonb_array_elements(v_items) x
    on conflict (player_id) do update
      set tries = case when s.queued_hash = excluded.queued_hash then s.tries + 1 else 1 end,
          queued_hash = excluded.queued_hash, queued_at = excluded.queued_at, request_id = excluded.request_id;
    v_total := v_total + jsonb_array_length(v_items);
  end loop;
  return v_total;
end;
$$;
revoke all on function public.queue_changed_analysis(timestamptz) from public, anon, authenticated;

select cron.schedule('strive-analysis', '2-57/5 * * * *', 'select public.queue_changed_analysis()');

-- 확인용:
--   select s.done_at at time zone 'Asia/Seoul' as 분석_끝, s.tries, h.status_code, h.content, h.error_msg
--     from public.analysis_state s left join net._http_response h on h.id = s.request_id
--    order by s.queued_at desc limit 5;
--   잠시 끄기: select cron.unschedule('strive-analysis');
