begin;

do $$
declare
  v_admin_id uuid;
  v_result jsonb;
  v_total_attendance_hours numeric := 0;
  v_has_attendance_field boolean := false;
  v_nov_attended_count integer := 0;
begin
  select id into v_admin_id
  from public.profiles
  where role = 'admin' and is_active = true and deleted_at is null
  order by created_at asc
  limit 1;

  if v_admin_id is not null then
    perform set_config('request.jwt.claim.sub', v_admin_id::text, true);
    perform set_config('request.jwt.claim.role', 'authenticated', true);

    select count(*) into v_nov_attended_count
    from public.attendance_daily_records
    where attendance_date between '2026-11-01' and '2026-11-30'
      and is_attended = true
      and public.can_admin_manage_attendance_profile(profile_id);

    v_result := public.admin_payroll_statistics_inputs('2026-11-01'::date, '2026-11-30'::date);

    if v_nov_attended_count > 0 then
      select
        bool_or(elem ? 'attendanceHours'),
        coalesce(sum((elem->>'attendanceHours')::numeric), 0)
      into v_has_attendance_field, v_total_attendance_hours
      from jsonb_array_elements(coalesce(v_result->'work', '[]'::jsonb)) elem;

      if not coalesce(v_has_attendance_field, false) then
        raise exception 'admin_payroll_statistics_inputs work rows must include attendanceHours';
      end if;
      if v_total_attendance_hours <= 0 then
        raise exception 'Expected positive attendanceHours for 2026-11 when attended records exist, got %', v_total_attendance_hours;
      end if;
    end if;
  end if;
end $$;

rollback;
