begin;

do $$
declare
  v_today date := (now() at time zone 'Asia/Shanghai')::date;
  v_store_id uuid;
  v_other_store_id uuid;
  v_staff_id uuid;
  v_admin_id uuid;
  v_board jsonb;
  v_denied boolean := false;
begin
  -- Verify RLS is enabled on both schedule board tables.
  if not exists (
    select 1 from pg_class c join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public' and c.relname = 'attendance_group_members' and c.relrowsecurity = true
  ) then
    raise exception 'attendance_group_members must have RLS enabled';
  end if;
  if not exists (
    select 1 from pg_class c join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public' and c.relname = 'attendance_schedule_entries' and c.relrowsecurity = true
  ) then
    raise exception 'attendance_schedule_entries must have RLS enabled';
  end if;

  -- Verify authenticated role cannot read raw tables directly.
  if has_table_privilege('authenticated', 'public.attendance_group_members', 'SELECT')
     or has_table_privilege('authenticated', 'public.attendance_schedule_entries', 'SELECT') then
    raise exception 'authenticated must not have direct table SELECT on schedule board tables';
  end if;

  select id into v_store_id from public.stores where is_active = true order by name limit 1;
  select id into v_other_store_id from public.stores where is_active = true and id <> v_store_id order by name limit 1;
  select id into v_staff_id from public.profiles where is_active = true and deleted_at is null and role = 'staff' and store_id = v_store_id limit 1;
  select id into v_admin_id from public.profiles where is_active = true and deleted_at is null and role = 'admin' limit 1;

  if v_store_id is not null and v_staff_id is not null then
    insert into public.attendance_group_members(corp_id, store_id, profile_id, dingtalk_user_id, employee_name, group_id, group_name, in_group)
    values
      ('test-corp', v_store_id, null, 'dt-in-group', '测试在组员工', 'g-1', '测试考勤组', true),
      ('test-corp', v_store_id, null, 'dt-out-group', '测试不在组员工', 'g-1', '测试考勤组', false)
    on conflict (corp_id, store_id, dingtalk_user_id) do update set in_group = excluded.in_group, employee_name = excluded.employee_name;

    insert into public.attendance_schedule_entries(corp_id, store_id, profile_id, dingtalk_user_id, employee_name, group_id, group_name, schedule_date, shift_id, shift_name, is_rest)
    values
      ('test-corp', v_store_id, null, 'dt-in-group', '测试在组员工', 'g-1', '测试考勤组', v_today - 1, 's1', 'A', false),
      ('test-corp', v_store_id, null, 'dt-in-group', '测试在组员工', 'g-1', '测试考勤组', v_today, 's1', 'A', false),
      ('test-corp', v_store_id, null, 'dt-in-group', '测试在组员工', 'g-1', '测试考勤组', v_today + 1, null, '休息', true),
      ('test-corp', v_store_id, null, 'dt-out-group', '测试不在组员工', 'g-1', '测试考勤组', v_today, 's2', 'B', false)
    on conflict (corp_id, store_id, dingtalk_user_id, schedule_date) do update set shift_name = excluded.shift_name, is_rest = excluded.is_rest;

    perform set_config('request.jwt.claim.sub', v_staff_id::text, true);
    perform set_config('request.jwt.claim.role', 'authenticated', true);

    v_board := public.get_public_schedule_board(v_store_id, v_today - 5, 7);

    if (v_board->>'fromDate')::date <> v_today then
      raise exception 'Past fromDate must be clamped to today, got %', v_board->>'fromDate';
    end if;
    if position('测试不在组员工' in v_board::text) > 0 then
      raise exception 'Out-of-group employee must not appear in public schedule board';
    end if;
    if position('测试在组员工' in v_board::text) = 0 then
      raise exception 'In-group employee must appear in public schedule board';
    end if;
    if position('dt-in-group' in v_board::text) > 0 then
      raise exception 'dingtalk_user_id must not leak into public schedule board response';
    end if;

    -- Check unauthorized store rejection if staff does not have access to v_other_store_id.
    if v_other_store_id is not null and not exists (
      select 1 from public.profile_store_access where profile_id = v_staff_id and store_id = v_other_store_id
    ) and not exists (
      select 1 from public.profile_store_assignment_periods
      where profile_id = v_staff_id and store_id = v_other_store_id
        and effective_from <= v_today and (effective_to is null or effective_to > v_today)
    ) then
      begin
        perform public.get_public_schedule_board(v_other_store_id, v_today, 7);
      exception when sqlstate '42501' then
        v_denied := true;
      end;
      if not v_denied then
        raise exception 'Unauthorized store access must be denied with 42501';
      end if;
    end if;
  end if;
end $$;

rollback;
