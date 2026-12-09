-- Restore attendanceHours and cross-store dated work allocation in
-- admin_payroll_statistics_inputs while preserving 0181 operating-store revenue filtering.
-- Migration 0181 accidentally reverted admin_payroll_statistics_inputs to call
-- admin_payroll_statistics_inputs_before_manual_revenue (0137), which returned
-- attendanceDays without attendanceHours, causing totalHours to count only overtimeHours.

create or replace function public.admin_payroll_statistics_inputs(p_from date, p_to date)
returns jsonb
language plpgsql
security definer
set search_path = public
stable
as $$
declare
  v_result jsonb;
  v_revenues jsonb;
  v_work jsonb;
begin
  v_result := public.admin_payroll_statistics_inputs_before_manual_revenue(p_from, p_to);

  -- 1. Preserve 0181 operating-store-filtered revenue calculation (manual cumulative or POS daily).
  with month_segments as (
    select month_start::date,
      greatest(p_from, month_start::date) segment_from,
      least(p_to, (month_start + interval '1 month - 1 day')::date) segment_to
    from generate_series(date_trunc('month', p_from), date_trunc('month', p_to), interval '1 month') month_start
  ), store_segments as (
    select store.id store_id, segment.month_start, segment.segment_from, segment.segment_to
    from public.stores store cross join month_segments segment
    where store.is_active and public.has_store_access(store.id)
  ), resolved as (
    select segment.store_id,
      greatest(
        case when end_input.input_mode = 'manual' then coalesce(end_input.manual_cumulative_amount, 0)
          else coalesce(end_daily.amount, 0) end
        - case when segment.segment_from = segment.month_start then 0
          when start_input.input_mode = 'manual' then coalesce(start_input.manual_cumulative_amount, 0)
          else coalesce(start_daily.amount, 0) end,
        0
      ) amount
    from store_segments segment
    left join lateral (
      select input.input_mode, input.manual_cumulative_amount
      from public.payroll_store_revenue_inputs input
      where input.store_id = segment.store_id
        and public.store_is_operating_on(input.store_id, input.as_of_date)
        and input.as_of_date between segment.month_start and segment.segment_to
      order by input.as_of_date desc, input.updated_at desc limit 1
    ) end_input on true
    left join lateral (
      select coalesce(sum(revenue.confirmed_amount), 0) amount
      from public.payroll_store_revenues revenue
      where revenue.store_id = segment.store_id
        and public.store_is_operating_on(revenue.store_id, revenue.revenue_date)
        and revenue.revenue_date between segment.month_start and segment.segment_to
    ) end_daily on true
    left join lateral (
      select input.input_mode, input.manual_cumulative_amount
      from public.payroll_store_revenue_inputs input
      where input.store_id = segment.store_id
        and public.store_is_operating_on(input.store_id, input.as_of_date)
        and input.as_of_date between segment.month_start and segment.segment_from - 1
      order by input.as_of_date desc, input.updated_at desc limit 1
    ) start_input on true
    left join lateral (
      select coalesce(sum(revenue.confirmed_amount), 0) amount
      from public.payroll_store_revenues revenue
      where revenue.store_id = segment.store_id
        and public.store_is_operating_on(revenue.store_id, revenue.revenue_date)
        and revenue.revenue_date between segment.month_start and segment.segment_from - 1
    ) start_daily on true
  ), totals as (
    select store_id, round(sum(amount), 2) amount from resolved group by store_id
  )
  select coalesce(jsonb_agg(jsonb_build_object('storeId', total.store_id, 'amount', total.amount) order by total.store_id), '[]'::jsonb)
  into v_revenues from totals total;

  -- 2. Restore 0176 attendanceHours + dated store scope + configurable fieldwork allocation + approved overtime.
  with attendance_rows as (
    select daily.*
    from public.attendance_daily_records daily
    where daily.attendance_date between p_from and p_to
      and public.can_admin_manage_attendance_profile(daily.profile_id)
  ), punch_flags as (
    select daily.profile_id, daily.attendance_date,
      bool_or(
        lower(coalesce(punch.source_type, '')) similar to '%(outside|field|外勤)%'
        or lower(coalesce(punch.location_result, '')) similar to '%(outside|field|外勤)%'
      ) any_fieldwork,
      bool_or(punch.check_type = 'on_duty' and (
        lower(coalesce(punch.source_type, '')) similar to '%(outside|field|外勤)%'
        or lower(coalesce(punch.location_result, '')) similar to '%(outside|field|外勤)%'
      )) on_fieldwork,
      bool_or(punch.check_type = 'off_duty' and (
        lower(coalesce(punch.source_type, '')) similar to '%(outside|field|外勤)%'
        or lower(coalesce(punch.location_result, '')) similar to '%(outside|field|外勤)%'
      )) off_fieldwork
    from attendance_rows daily
    join public.attendance_punch_records punch on punch.daily_record_id = daily.id
    group by daily.profile_id, daily.attendance_date
  ), eligible_days as (
    select row.profile_id, row.attendance_date,
      coalesce(
        max(greatest(extract(epoch from (row.planned_off_at - row.planned_on_at)) / 3600 - 1, 0))
          filter (where row.planned_on_at is not null and row.planned_off_at > row.planned_on_at),
        max(greatest(extract(epoch from (row.actual_off_at - row.actual_on_at)) / 3600 - 1, 0))
          filter (where row.actual_on_at is not null and row.actual_off_at > row.actual_on_at),
        8
      ) attendance_hours,
      bool_or(row.daily_status = 'fieldwork' or row.on_duty_result = 'fieldwork' or row.off_duty_result = 'fieldwork')
        or coalesce(bool_or(flag.any_fieldwork), false) any_fieldwork,
      bool_or(row.on_duty_result = 'fieldwork') or coalesce(bool_or(flag.on_fieldwork), false) on_fieldwork,
      bool_or(row.off_duty_result = 'fieldwork') or coalesce(bool_or(flag.off_fieldwork), false) off_fieldwork
    from attendance_rows row
    left join punch_flags flag using(profile_id, attendance_date)
    group by row.profile_id, row.attendance_date
    having bool_or(row.is_attended)
  ), scheduled_stores as (
    select distinct row.profile_id, row.attendance_date,
      public.payroll_membership_store(row.profile_id, row.attendance_date, row.store_id) store_id
    from attendance_rows row
    join eligible_days day using(profile_id, attendance_date)
    where row.is_attended and public.has_store_access(row.store_id)
  ), punch_stores as (
    select distinct row.profile_id, row.attendance_date,
      public.payroll_membership_store(row.profile_id, row.attendance_date, public.payroll_resolve_attendance_store(punch.store_id, punch.location_name)) store_id
    from attendance_rows row
    join eligible_days day using(profile_id, attendance_date)
    join public.attendance_punch_records punch on punch.daily_record_id = row.id
  ), day_stores as (
    select profile_id, attendance_date, store_id from scheduled_stores
    union
    select profile_id, attendance_date, store_id from punch_stores where store_id is not null
  ), day_store_counts as (
    select profile_id, attendance_date, count(*) store_count
    from day_stores
    group by profile_id, attendance_date
  ), day_rules as (
    select day.*,
      rule.profile_id rule_profile_id,
      rule.source_store_id,
      rule.target_store_id,
      rule.target_ratio
    from eligible_days day
    left join public.payroll_attendance_allocation_rules rule
      on rule.profile_id = day.profile_id
      and rule.is_enabled
      and exists(select 1 from public.profile_store_ids_on(day.profile_id, day.attendance_date) scope where scope.store_id = rule.source_store_id)
      and exists(select 1 from public.profile_store_ids_on(day.profile_id, day.attendance_date) scope where scope.store_id = rule.target_store_id)
      and day.attendance_date >= rule.effective_from
      and (rule.effective_to is null or day.attendance_date <= rule.effective_to)
      and exists (
        select 1 from scheduled_stores scheduled
        where scheduled.profile_id = day.profile_id
          and scheduled.attendance_date = day.attendance_date
          and scheduled.store_id = rule.source_store_id
      )
      and case rule.punch_scope
        when 'on_duty' then day.on_fieldwork
        when 'off_duty' then day.off_fieldwork
        else day.any_fieldwork
      end
  ), day_weights as (
    select day.profile_id, day.attendance_date, day.source_store_id store_id,
      1 - day.target_ratio weight
    from day_rules day where day.rule_profile_id is not null
    union all
    select day.profile_id, day.attendance_date, day.target_store_id store_id,
      day.target_ratio weight
    from day_rules day where day.rule_profile_id is not null
    union all
    select day.profile_id, day.attendance_date, store.store_id,
      1.0 / nullif(store_count.store_count, 0) weight
    from day_rules day
    join day_stores store using(profile_id, attendance_date)
    join day_store_counts store_count using(profile_id, attendance_date)
    where day.rule_profile_id is null
  ), allocated_attendance as (
    select date_trunc('month', day.attendance_date)::date payroll_month,
      day.profile_id, weight.store_id,
      round(sum(day.attendance_hours * weight.weight), 4) attendance_hours
    from eligible_days day
    join day_weights weight using(profile_id, attendance_date)
    group by 1, 2, 3
  ), overtime as (
    select date_trunc('month', request.overtime_date)::date payroll_month,
      request.profile_id, request.store_id,
      round(sum(request.hours), 2) overtime_hours,
      round(sum(request.hours * coalesce(request.approved_hourly_rate, 0)), 2) overtime_cost
    from public.payroll_overtime_requests request
    where request.overtime_date between p_from and p_to
      and request.status = 'approved'
      and public.can_admin_manage_attendance_profile(request.profile_id)
      and public.has_store_access(request.store_id)
    group by 1, 2, 3
  ), work_keys as (
    select payroll_month, profile_id, store_id from allocated_attendance
    union
    select payroll_month, profile_id, store_id from overtime
  ), work_rows as (
    select key.payroll_month, key.profile_id, key.store_id,
      coalesce(attendance.attendance_hours, 0) attendance_hours,
      coalesce(overtime.overtime_hours, 0) overtime_hours,
      coalesce(overtime.overtime_cost, 0) overtime_cost
    from work_keys key
    left join allocated_attendance attendance using(payroll_month, profile_id, store_id)
    left join overtime using(payroll_month, profile_id, store_id)
  )
  select coalesce(jsonb_agg(jsonb_build_object(
    'payrollMonth', row.payroll_month,
    'profileId', row.profile_id,
    'storeId', row.store_id,
    'attendanceHours', row.attendance_hours,
    'overtimeHours', row.overtime_hours,
    'overtimeCost', row.overtime_cost
  ) order by row.payroll_month, row.profile_id, row.store_id), '[]'::jsonb)
  into v_work from work_rows row;

  v_result := jsonb_set(v_result, '{revenues}', v_revenues, true);
  v_result := jsonb_set(v_result, '{work}', v_work, true);
  return v_result;
end;
$$;

revoke all on function public.admin_payroll_statistics_inputs(date, date) from public, anon;
grant execute on function public.admin_payroll_statistics_inputs(date, date) to authenticated;

comment on function public.admin_payroll_statistics_inputs(date, date) is
  'Returns payroll statistics inputs with scheduled/actual attendance hours (minus 1h meal break), dated cross-store work allocation, approved overtime, and operating-store revenues.';

notify pgrst, 'reload schema';
