-- Strive Athlete Monitor — 앱 안 계정 삭제 (선수 본인)
-- 적용: SQL Editor → 전체 실행 (idempotent). training-log.sql, consent.sql 다음.
--
-- 두 함수 모두 서버(Edge Function account-delete)만 부른다. 비밀번호 확인과 저장 공간의 파일 삭제는 그쪽에서 한다.
-- 선수 번호를 입력받지 않고, 로그인한 계정에 연결된 선수만 지운다. 되돌릴 수 없다.
-- 스태프 계정은 여기서 지우지 않는다 (처방·의무 기록의 작성자 처리를 정한 뒤에 만든다).
-- 선수 기록 표를 새로 만들면 players 에 on delete cascade 로 연결한다. 연결하지 않은 표는 아래 delete_player_account 에 넣는다
-- (빠지면 시험 install/account-delete-check.py 가 실패한다).

-- 지워도 되는 계정인지, 저장 공간에서 지울 파일은 무엇인지
create or replace function public.account_delete_plan(p_user uuid)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare
  v_ids   text[];
  v_files jsonb;
begin
  if not exists (select 1 from auth.users where id = p_user) then
    return jsonb_build_object('ok', false, 'error', 'no_account', 'message', '이미 삭제된 계정입니다.');
  end if;
  if exists (select 1 from public.team_members where user_id = p_user and role not in ('player', 'parent'))
     or exists (select 1 from public.coach_members_pending where user_id = p_user) then
    return jsonb_build_object('ok', false, 'error', 'staff_account', 'message', '스태프 계정은 앱에서 삭제할 수 없습니다. 관리자에게 요청해 주세요.');
  end if;

  select coalesce(array_agg(distinct player_id), '{}') into v_ids
    from public.team_members where user_id = p_user and role = 'player' and player_id is not null;

  select coalesce(jsonb_agg(jsonb_build_object('bucket', bucket, 'path', path)), '[]') into v_files from (
    select o.bucket_id as bucket, o.name as path
      from storage.objects o
     where o.bucket_id = 'gps-screenshots' and (storage.foldername(o.name))[1] = p_user::text
    union
    -- 이 선수의 개인 일정에만 붙은 훈련일지 사진. 다른 일정에도 붙어 있으면 남긴다
    select 'training-logs', x.path
      from public.training_plan t cross join lateral unnest(t.log_paths) as x(path)
     where t.player_id = any(v_ids)
       and not exists (select 1 from public.training_plan k
                        where x.path = any(k.log_paths) and (k.player_id is null or k.player_id <> all(v_ids)))
  ) f;

  return jsonb_build_object('ok', true, 'files', v_files,
    'whoop', coalesce((select jsonb_agg(jsonb_build_object('access_token', w.access_token, 'refresh_token', w.refresh_token, 'token_expires_at', w.token_expires_at))
                         from public.whoop_connections w where w.player_id = any(v_ids)), '[]'));
end;
$$;

-- 기록과 로그인 계정을 한 번에 지운다. 중간에 실패하면 모두 그대로 남아 다시 시도할 수 있다
create or replace function public.delete_player_account(p_user uuid)
returns jsonb language plpgsql volatile security definer set search_path = public as $$
declare
  v_plan  jsonb := public.account_delete_plan(p_user);
  v_ids   text[];
  p       record;
  v_names text[];
begin
  if not (v_plan->>'ok')::boolean then return v_plan; end if;

  select coalesce(array_agg(distinct player_id), '{}') into v_ids
    from public.team_members where user_id = p_user and role = 'player' and player_id is not null;

  for p in select pl.id, pl.team_id, pl.display_name, pc.config->>'csv_name' as csv_name
             from public.players pl left join public.player_configs pc on pc.player_id = pl.id
            where pl.id = any(v_ids) for update of pl loop
    -- 이 선수를 가리키는 이름: "이름(소속팀)", "이름", GPS 파일의 이름
    select coalesce(array_agg(distinct n), '{}') into v_names from (
      select regexp_replace(x, '\s+', '', 'g') as n
        from unnest(array[p.display_name, split_part(p.display_name, '(', 1), p.csv_name]) x
    ) y where length(n) >= 2;

    -- GPS 원본: 파일 전체가 아니라 이 선수의 줄만. 연결되지 않은 줄은 팀에 같은 이름이 또 없을 때만 지운다
    delete from public.gps_raw_uploads g
     where g.matched_player_id = p.id
        or (g.matched_player_id is null and g.team_id = p.team_id
            and regexp_replace(g.csv_player_name, '\s+', '', 'g') = any(v_names)
            and not exists (select 1 from public.players o
                             where o.team_id = p.team_id and o.id <> p.id
                               and regexp_replace(split_part(o.display_name, '(', 1), '\s+', '', 'g')
                                 = regexp_replace(split_part(p.display_name, '(', 1), '\s+', '', 'g')));

    -- AI 질문 기록: 이 선수를 골랐거나 이름·번호가 나온 질문은 통째로
    delete from public.ai_query_log l
     where l.player_id = p.id
        or exists (select 1 from unnest(v_names || p.id) n
                    where position(n in regexp_replace(concat_ws(' ', l.question, l.final_text, l.tool_calls::text, l.error_message), '\s+', '', 'g')) > 0);
  end loop;

  delete from public.training_plan      where player_id = any(v_ids);
  delete from public.device_tokens      where user_id = p_user or player_id = any(v_ids);
  delete from public.password_reset_log where target_user = p_user or player_id = any(v_ids);
  delete from public.team_members       where user_id = p_user or player_id = any(v_ids);
  delete from public.players            where id = any(v_ids);   -- 컨디션·통증·부상·GPS·처방·동의 등은 함께 지워진다
  delete from auth.users                where id = p_user;       -- 로그인 정보와 모든 기기의 로그인
  return jsonb_build_object('ok', true);
end;
$$;

revoke all on function public.account_delete_plan(uuid)   from public, anon, authenticated;
revoke all on function public.delete_player_account(uuid) from public, anon, authenticated;
grant execute on function public.account_delete_plan(uuid)   to service_role;
grant execute on function public.delete_player_account(uuid) to service_role;
notify pgrst, 'reload schema';
