begin;

do $$
declare
  v_today date := (now() at time zone 'Asia/Shanghai')::date;
  v_store_id uuid;
  v_staff_id uuid;
  v_admin_id uuid;
  v_board jsonb;
  v_settings jsonb;
  v_denied boolean := false;
begin
  -- Verify RLS & privileges on attendance_shift_cache.
  if not exists (
    select 1 from pg_class c join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public' and c.relname = 'attendance_shift_cache' and c.relrowsecurity = true
  ) then
    raise exception 'attendance_shift_cache must have RLS enabled';
  end if;
  if has_table_privilege('authenticated', 'public.attendance_shift_cache', 'SELECT') then
    raise exception 'authenticated must not have direct SELECT on attendance_shift_cache';
  end if;

  -- Verify cron job exists.
  if not exists (select 1 from cron.job where jobname = 'storehub-schedule-board-sync') then
    raise exception 'storehub-schedule-board-sync cron job must be registered';
  end if;

  select id into v_store_id from public.stores where is_active = true order by public.store_is_operating_on(id, v_today) desc, name asc limit 1;
  select id into v_staff_id from public.profiles where is_active = true and deleted_at is null and role = 'staff' limit 1;
  select id into v_admin_id from public.profiles where is_active = true and deleted_at is null and role = 'admin' limit 1;

  if v_store_id is not null and v_staff_id is not null then
    insert into public.attendance_group_members(corp_id, store_id, profile_id, dingtalk_user_id, employee_name, group_id, group_name, in_group)
    values ('test-corp', v_store_id, null, 'dt-open-view', '公开排班测试员', 'g-open', '测试组', true)
    on conflict (corp_id, store_id, dingtalk_user_id) do update set in_group = true, employee_name = excluded.employee_name;

    insert into public.attendance_schedule_entries(corp_id, store_id, profile_id, dingtalk_user_id, employee_name, group_id, group_name, schedule_date, shift_id, shift_name, is_rest)
    values ('test-corp', v_store_id, null, 'dt-open-view', '公开排班测试员', 'g-open', '测试组', v_today, 's1', 'A', false)
    on conflict (corp_id, store_id, dingtalk_user_id, schedule_date) do update set shift_name = excluded.shift_name;

    -- Staff can read public schedule board directly without extra store/attendance permissions.
    perform set_config('request.jwt.claim.sub', v_staff_id::text, true);
    perform set_config('request.jwt.claim.role', 'authenticated', true);

    v_board := public.get_public_schedule_board(v_store_id, v_today, 7);
    if position('公开排班测试员' in v_board::text) = 0 then
      raise exception 'Active staff must be able to read public schedule board without extra permissions';
    end if;

    -- Staff cannot read or modify admin schedule sync settings.
    v_denied := false;
    begin
      perform public.get_schedule_board_sync_settings();
    exception when sqlstate '42501' then
      v_denied := true;
    end;
    if not v_denied then
      raise exception 'Staff must be denied from get_schedule_board_sync_settings';
    end if;

    v_denied := false;
    begin
      perform public.admin_save_schedule_board_sync_settings(true, 12, '09:00'::time, 7);
    exception when sqlstate '42501' then
      v_denied := true;
    end;
    if not v_denied then
      raise exception 'Staff must be denied from admin_save_schedule_board_sync_settings';
    end if;
  end if;

  if v_admin_id is not null and exists (select 1 from private.attendance_automation_config where singleton) then
    perform set_config('request.jwt.claim.sub', v_admin_id::text, true);
    perform set_config('request.jwt.claim.role', 'authenticated', true);

    v_settings := public.admin_save_schedule_board_sync_settings(true, 12, '09:30'::time, 7);
    if (v_settings->>'intervalHours')::integer <> 12
       or (v_settings->>'syncTime') <> '09:30'
       or (v_settings->>'lookaheadDays')::integer <> 7 then
      raise exception 'Admin schedule sync settings did not persist as expected: %', v_settings;
    end if;
  end if;
end $$;

rollback;
