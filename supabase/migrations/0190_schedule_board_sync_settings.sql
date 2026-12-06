-- Dedicated low-API auto-sync settings for the public schedule board,
-- 7-day shift name cache, and permission-free display access for all active accounts.

create table if not exists public.attendance_shift_cache (
  corp_id text not null,
  shift_id text not null,
  shift_name text not null,
  updated_at timestamptz not null default now(),
  primary key (corp_id, shift_id)
);

alter table public.attendance_shift_cache enable row level security;
revoke all on public.attendance_shift_cache from public, anon, authenticated;
grant all on public.attendance_shift_cache to service_role;

alter table private.attendance_automation_config
  add column if not exists schedule_sync_enabled boolean not null default true,
  add column if not exists schedule_sync_interval_hours integer not null default 24,
  add column if not exists schedule_sync_time time not null default '08:00'::time,
  add column if not exists schedule_sync_days integer not null default 7,
  add column if not exists schedule_last_dispatched_at timestamptz,
  add column if not exists schedule_last_synced_at timestamptz,
  add column if not exists schedule_last_api_calls integer not null default 0,
  add column if not exists schedule_last_status text,
  add column if not exists schedule_last_error text,
  add column if not exists schedule_configured_by uuid,
  add column if not exists schedule_configured_at timestamptz;

do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conname = 'attendance_automation_schedule_interval_check'
      and conrelid = 'private.attendance_automation_config'::regclass
  ) then
    alter table private.attendance_automation_config
      add constraint attendance_automation_schedule_interval_check
      check (schedule_sync_interval_hours in (6, 12, 24, 48, 72, 168));
  end if;

  if not exists (
    select 1 from pg_constraint
    where conname = 'attendance_automation_schedule_days_check'
      and conrelid = 'private.attendance_automation_config'::regclass
  ) then
    alter table private.attendance_automation_config
      add constraint attendance_automation_schedule_days_check
      check (schedule_sync_days between 3 and 14);
  end if;
end $$;

create or replace function private.dispatch_schedule_board_sync()
returns bigint
language plpgsql
security definer
set search_path = public, private, extensions
as $$
declare
  v_config private.attendance_automation_config%rowtype;
  v_local_now timestamp := clock_timestamp() at time zone 'Asia/Shanghai';
  v_due boolean := false;
  v_request_id bigint;
begin
  select * into v_config
  from private.attendance_automation_config
  where singleton
  for update;

  if not found or not v_config.schedule_sync_enabled or v_config.function_url is null then
    return null;
  end if;

  if v_config.schedule_sync_interval_hours < 24 then
    v_due := v_config.schedule_last_dispatched_at is null
      or clock_timestamp() >= v_config.schedule_last_dispatched_at + make_interval(hours => v_config.schedule_sync_interval_hours);
  else
    v_due := (v_local_now::time >= v_config.schedule_sync_time)
      and (
        v_config.schedule_last_dispatched_at is null
        or (v_local_now::date - (v_config.schedule_last_dispatched_at at time zone 'Asia/Shanghai')::date) >= (v_config.schedule_sync_interval_hours / 24)
      );
  end if;

  if not v_due then
    return null;
  end if;

  update private.attendance_automation_config
  set schedule_last_dispatched_at = clock_timestamp()
  where singleton;

  select net.http_post(
    url := v_config.function_url,
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'x-storehub-cron-secret', v_config.cron_token
    ),
    body := jsonb_build_object(
      'action', 'scheduled-schedule-sync',
      'days', v_config.schedule_sync_days
    ),
    timeout_milliseconds := 25000
  ) into v_request_id;

  return v_request_id;
end;
$$;

revoke all on function private.dispatch_schedule_board_sync() from public, anon, authenticated;

create or replace function public.record_schedule_board_sync_result(
  p_status text,
  p_api_calls integer,
  p_error text default null
)
returns void
language plpgsql
security definer
set search_path = public, private
as $$
begin
  if auth.role() <> 'service_role' then
    raise exception 'service role required' using errcode = '42501';
  end if;

  update private.attendance_automation_config
  set schedule_last_synced_at = case when p_status = 'succeeded' then clock_timestamp() else schedule_last_synced_at end,
      schedule_last_api_calls = greatest(coalesce(p_api_calls, 0), 0),
      schedule_last_status = p_status,
      schedule_last_error = nullif(left(coalesce(p_error, ''), 300), '')
  where singleton;
end;
$$;

revoke all on function public.record_schedule_board_sync_result(text, integer, text) from public, anon, authenticated;
grant execute on function public.record_schedule_board_sync_result(text, integer, text) to service_role;

create or replace function public.get_schedule_board_sync_settings()
returns jsonb
language plpgsql
stable
security definer
set search_path = public, private
as $$
declare
  v_config private.attendance_automation_config%rowtype;
begin
  if public.current_user_role() <> 'admin' then
    raise exception '需要管理员权限' using errcode = '42501';
  end if;

  select * into v_config
  from private.attendance_automation_config
  where singleton;

  return jsonb_build_object(
    'configured', v_config.singleton is not null,
    'enabled', coalesce(v_config.schedule_sync_enabled, true),
    'intervalHours', coalesce(v_config.schedule_sync_interval_hours, 24),
    'syncTime', to_char(coalesce(v_config.schedule_sync_time, '08:00'::time), 'HH24:MI'),
    'lookaheadDays', coalesce(v_config.schedule_sync_days, 7),
    'lastDispatchedAt', v_config.schedule_last_dispatched_at,
    'lastSyncedAt', v_config.schedule_last_synced_at,
    'lastApiCalls', coalesce(v_config.schedule_last_api_calls, 0),
    'lastStatus', v_config.schedule_last_status,
    'lastError', v_config.schedule_last_error,
    'configuredAt', v_config.schedule_configured_at
  );
end;
$$;

revoke all on function public.get_schedule_board_sync_settings() from public, anon;
grant execute on function public.get_schedule_board_sync_settings() to authenticated;

create or replace function public.admin_save_schedule_board_sync_settings(
  p_enabled boolean,
  p_interval_hours integer,
  p_sync_time time,
  p_lookahead_days integer
)
returns jsonb
language plpgsql
security definer
set search_path = public, private, cron
as $$
declare
  v_issuer text;
  v_url text;
  v_token text;
  v_job record;
begin
  if public.current_user_role() <> 'admin' then
    raise exception '需要管理员权限' using errcode = '42501';
  end if;

  if p_interval_hours not in (6, 12, 24, 48, 72, 168) then
    raise exception '同步周期仅支持每 6 小时、12 小时、每天、每 2 天、每 3 天或每周';
  end if;

  if p_sync_time is null then
    raise exception '请设置有效的同步时间';
  end if;

  if p_lookahead_days is null or p_lookahead_days < 3 or p_lookahead_days > 14 then
    raise exception '未来排班天数应设置在 3 至 14 天之间';
  end if;

  if exists (select 1 from private.attendance_automation_config where singleton) then
    update private.attendance_automation_config
    set schedule_sync_enabled = coalesce(p_enabled, true),
        schedule_sync_interval_hours = p_interval_hours,
        schedule_sync_time = p_sync_time,
        schedule_sync_days = p_lookahead_days,
        schedule_configured_by = auth.uid(),
        schedule_configured_at = now()
    where singleton;
  else
    v_issuer := coalesce(auth.jwt()->>'iss', '');
    if v_issuer !~ '^https?://[^/]+/auth/v1/?$' then
      raise exception '无法确认当前后端服务地址';
    end if;
    v_url := regexp_replace(v_issuer, '/auth/v1/?$', '/functions/v1/dingtalk-attendance');
    v_token := gen_random_uuid()::text || gen_random_uuid()::text;

    insert into private.attendance_automation_config (
      singleton, function_url, cron_token, enabled,
      schedule_sync_enabled, schedule_sync_interval_hours, schedule_sync_time, schedule_sync_days,
      schedule_configured_by, schedule_configured_at
    ) values (
      true, v_url, v_token, false,
      coalesce(p_enabled, true), p_interval_hours, p_sync_time, p_lookahead_days,
      auth.uid(), now()
    );
  end if;

  for v_job in select jobid from cron.job where jobname = 'storehub-schedule-board-sync' loop
    perform cron.unschedule(v_job.jobid);
  end loop;

  perform cron.schedule(
    'storehub-schedule-board-sync',
    '*/5 * * * *',
    $cron$select private.dispatch_schedule_board_sync();$cron$
  );

  return public.get_schedule_board_sync_settings();
end;
$$;

revoke all on function public.admin_save_schedule_board_sync_settings(boolean, integer, time, integer) from public, anon;
grant execute on function public.admin_save_schedule_board_sync_settings(boolean, integer, time, integer) to authenticated;

-- Register the lightweight schedule-board sync cron job immediately when automation config exists.
do $$
declare
  v_job record;
begin
  for v_job in select jobid from cron.job where jobname = 'storehub-schedule-board-sync' loop
    perform cron.unschedule(v_job.jobid);
  end loop;

  perform cron.schedule(
    'storehub-schedule-board-sync',
    '*/5 * * * *',
    $cron$select private.dispatch_schedule_board_sync();$cron$
  );
end $$;

-- Open read-only schedule board display to all active logged-in accounts
-- without requiring store-management or attendance permissions.
-- Still returns ONLY employeeName + shiftName (+ isRest) for in-group members
-- on today and future dates.
create or replace function public.get_public_schedule_board(
  p_store_id uuid default null,
  p_from_date date default null,
  p_days integer default 14
)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_profile public.profiles%rowtype;
  v_today date := (now() at time zone 'Asia/Shanghai')::date;
  v_from date;
  v_days integer;
  v_to date;
  v_visible_store_ids uuid[];
  v_selected_store_id uuid;
  v_stores jsonb := '[]'::jsonb;
  v_members jsonb := '[]'::jsonb;
  v_days_json jsonb := '[]'::jsonb;
  v_last_synced_at timestamptz;
begin
  if v_uid is null then
    raise exception '请先登录' using errcode = '42501';
  end if;

  select * into v_profile
  from public.profiles
  where id = v_uid and is_active = true and deleted_at is null;

  if v_profile.id is null then
    raise exception '当前账号无法查看排班信息' using errcode = '42501';
  end if;

  -- Every active logged-in employee can view operating stores (or stores that have synced schedules).
  select coalesce(array_agg(s.id order by public.store_is_operating_on(s.id, v_today) desc, s.name asc), '{}'::uuid[])
  into v_visible_store_ids
  from public.stores s
  where s.is_active = true
    and (
      public.store_is_operating_on(s.id, v_today)
      or exists (
        select 1 from public.attendance_schedule_entries e
        where e.store_id = s.id and e.schedule_date >= v_today
      )
      or exists (
        select 1 from public.attendance_group_members m
        where m.store_id = s.id and m.in_group = true
      )
    );

  if coalesce(cardinality(v_visible_store_ids), 0) = 0 then
    select coalesce(array_agg(s.id order by s.name asc), '{}'::uuid[])
    into v_visible_store_ids
    from public.stores s
    where s.is_active = true;
  end if;

  if p_store_id is not null and (p_store_id = any(v_visible_store_ids)) then
    v_selected_store_id := p_store_id;
  elsif v_profile.store_id is not null
    and (v_profile.store_id = any(v_visible_store_ids))
    and public.store_is_operating_on(v_profile.store_id, v_today) then
    v_selected_store_id := v_profile.store_id;
  else
    select s.id into v_selected_store_id
    from public.stores s
    where s.id = any(v_visible_store_ids)
    order by
      public.store_is_operating_on(s.id, v_today) desc,
      exists (
        select 1 from public.attendance_schedule_entries e
        where e.store_id = s.id and e.schedule_date >= v_today
      ) desc,
      s.name asc
    limit 1;
  end if;

  v_from := greatest(coalesce(p_from_date, v_today), v_today);
  v_days := least(greatest(coalesce(p_days, 14), 1), 31);
  v_to := v_from + (v_days - 1);

  select coalesce(jsonb_agg(jsonb_build_object(
    'id', s.id,
    'name', s.name,
    'isOperating', public.store_is_operating_on(s.id, v_today)
  ) order by public.store_is_operating_on(s.id, v_today) desc, s.name asc), '[]'::jsonb)
  into v_stores
  from public.stores s
  where s.id = any(v_visible_store_ids);

  if v_selected_store_id is null then
    return jsonb_build_object(
      'today', v_today,
      'fromDate', v_from,
      'toDate', v_to,
      'selectedStoreId', null,
      'stores', v_stores,
      'members', '[]'::jsonb,
      'lastSyncedAt', null,
      'days', '[]'::jsonb
    );
  end if;

  select coalesce(jsonb_agg(jsonb_build_object(
    'employeeName', member_name,
    'groupName', group_name
  ) order by member_name asc), '[]'::jsonb)
  into v_members
  from (
    select distinct
      coalesce(p.display_name, m.employee_name) as member_name,
      m.group_name
    from public.attendance_group_members m
    left join public.profiles p on p.id = m.profile_id
    where m.store_id = v_selected_store_id
      and m.in_group = true
      and (m.profile_id is null or (p.is_active = true and p.deleted_at is null))
  ) active_members;

  select max(ts)
  into v_last_synced_at
  from (
    select max(synced_at) as ts from public.attendance_schedule_entries where store_id = v_selected_store_id
    union all
    select max(checked_at) as ts from public.attendance_group_members where store_id = v_selected_store_id
  ) synced;

  select coalesce(jsonb_agg(jsonb_build_object(
    'date', day_rows.schedule_date,
    'entries', day_rows.entries
  ) order by day_rows.schedule_date asc), '[]'::jsonb)
  into v_days_json
  from (
    select
      e.schedule_date,
      jsonb_agg(jsonb_build_object(
        'employeeName', coalesce(p.display_name, e.employee_name),
        'shiftName', e.shift_name,
        'isRest', e.is_rest
      ) order by e.is_rest asc, e.shift_name asc, coalesce(p.display_name, e.employee_name) asc) as entries
    from public.attendance_schedule_entries e
    join public.attendance_group_members m
      on m.corp_id = e.corp_id
      and m.store_id = e.store_id
      and m.dingtalk_user_id = e.dingtalk_user_id
      and m.in_group = true
    left join public.profiles p on p.id = coalesce(e.profile_id, m.profile_id)
    where e.store_id = v_selected_store_id
      and e.schedule_date between v_from and v_to
      and (coalesce(e.profile_id, m.profile_id) is null or (p.is_active = true and p.deleted_at is null))
    group by e.schedule_date
  ) day_rows;

  return jsonb_build_object(
    'today', v_today,
    'fromDate', v_from,
    'toDate', v_to,
    'selectedStoreId', v_selected_store_id,
    'stores', v_stores,
    'members', v_members,
    'lastSyncedAt', v_last_synced_at,
    'days', v_days_json
  );
end;
$$;

revoke all on function public.get_public_schedule_board(uuid, date, integer) from public, anon;
grant execute on function public.get_public_schedule_board(uuid, date, integer) to authenticated;

notify pgrst, 'reload schema';
