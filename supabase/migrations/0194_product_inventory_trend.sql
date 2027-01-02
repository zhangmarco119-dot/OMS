-- Single-product inventory stock & consumption trend RPC (1m / 3m / 6m)
-- Shared by Product Detail Page and Inventory Item Detail Modal.

create or replace function public.get_product_inventory_trend(
  p_store_id uuid default null,
  p_product_id uuid default null,
  p_product_name text default null,
  p_days integer default 180,
  p_reference_at timestamptz default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
stable
as $$
declare
  v_store_id uuid := p_store_id;
  v_product public.products%rowtype;
  v_store_name text := '';
  v_name_norm text;
  v_days integer := least(greatest(coalesce(p_days, 180), 7), 210);
  v_end_at timestamptz := coalesce(p_reference_at, now());
  v_lookback_start timestamptz;
  v_end_date date;
  v_start_date date;
  v_counts jsonb;
  v_arrivals jsonb;
  v_daily_revenues jsonb;
  v_revenue_inputs jsonb;
  v_benchmark jsonb;
  v_product_json jsonb := null;
begin
  if auth.uid() is null and current_user <> 'service_role' then
    raise exception 'authentication required' using errcode = '42501';
  end if;

  if p_product_id is not null then
    select * into v_product from public.products where id = p_product_id;
    if v_product.id is not null then
      if v_store_id is null then
        v_store_id := v_product.store_id;
      end if;
      select coalesce(s.name, '') into v_store_name from public.stores s where s.id = v_product.store_id;
      v_product_json := jsonb_build_object(
        'id', v_product.id,
        'store_id', v_product.store_id,
        'store_name', v_store_name,
        'name', v_product.name,
        'spec', v_product.spec,
        'count_unit', v_product.count_unit,
        'category_code', v_product.category_code,
        'product_code', v_product.product_code,
        'sort_order', v_product.sort_order,
        'is_active', v_product.is_active,
        'created_at', v_product.created_at,
        'updated_at', v_product.updated_at
      );
    end if;
  end if;

  if v_store_id is null then
    raise exception 'store id required' using errcode = '22023';
  end if;

  if current_user <> 'service_role' and not public.has_store_access(v_store_id) then
    raise exception 'store access required' using errcode = '42501';
  end if;

  if p_product_name is not null and btrim(p_product_name) <> '' then
    v_name_norm := lower(btrim(p_product_name));
  elsif v_product.id is not null then
    v_name_norm := lower(btrim(v_product.name));
  end if;

  -- Fetch an extra 45 days before the requested range so the first point inside the range
  -- still has a prior inventory count baseline to calculate period consumption.
  v_lookback_start := v_end_at - make_interval(days => v_days + 45);
  v_end_date := (v_end_at at time zone 'Asia/Shanghai')::date;
  v_start_date := ((v_lookback_start - interval '35 days') at time zone 'Asia/Shanghai')::date;

  select coalesce(jsonb_agg(jsonb_build_object(
    'task_id', t.id,
    'submitted_at', t.submitted_at,
    'quantity', ti.quantity,
    'count_unit', coalesce(ti.product_snapshot ->> 'count_unit', ''),
    'spec', coalesce(ti.product_snapshot ->> 'spec', ''),
    'product_id', ti.product_id,
    'product_name', coalesce(ti.product_snapshot ->> 'name', ''),
    'submitter_name', coalesce(pr.display_name, ''),
    'staff_note', ti.staff_note
  ) order by t.submitted_at asc, t.id asc), '[]'::jsonb)
  into v_counts
  from public.tasks t
  join public.task_items ti on ti.task_id = t.id
  left join public.profiles pr on pr.id = t.created_by
  where t.store_id = v_store_id
    and t.task_type = 'inventory'
    and t.status = 'submitted'
    and t.submitted_at >= v_lookback_start
    and t.submitted_at <= v_end_at
    and ti.quantity is not null
    and ti.status <> 'no_order_needed'
    and (
      (p_product_id is not null and ti.product_id = p_product_id)
      or (v_name_norm is not null and lower(btrim(coalesce(ti.product_snapshot ->> 'name', ''))) = v_name_norm)
    );

  select coalesce(jsonb_agg(jsonb_build_object(
    'report_id', r.id,
    'report_no', r.report_no,
    'arrival_date', r.arrival_date,
    'arrival_time', r.arrival_time,
    'effective_at', coalesce((r.arrival_date + r.arrival_time) at time zone 'Asia/Shanghai', r.submitted_at),
    'submitted_at', r.submitted_at,
    'reporter_name', r.reporter_name_snapshot,
    'item_id', i.id,
    'product_id', i.product_id,
    'product_name', i.product_name_snapshot,
    'quantity', i.quantity,
    'unit', i.unit,
    'note', i.note
  ) order by coalesce((r.arrival_date + r.arrival_time) at time zone 'Asia/Shanghai', r.submitted_at) asc, i.sort_order asc), '[]'::jsonb)
  into v_arrivals
  from public.arrival_reports r
  join public.arrival_report_items i on i.report_id = r.id
  where r.store_id = v_store_id
    and r.status in ('submitted', 'viewed')
    and coalesce((r.arrival_date + r.arrival_time) at time zone 'Asia/Shanghai', r.submitted_at) >= v_lookback_start
    and coalesce((r.arrival_date + r.arrival_time) at time zone 'Asia/Shanghai', r.submitted_at) <= v_end_at
    and (
      (p_product_id is not null and i.product_id = p_product_id)
      or (v_name_norm is not null and lower(btrim(i.product_name_snapshot)) = v_name_norm)
    );

  select coalesce(jsonb_agg(jsonb_build_object(
    'revenue_date', rev.revenue_date,
    'confirmed_amount', rev.confirmed_amount,
    'source', rev.source
  ) order by rev.revenue_date asc), '[]'::jsonb)
  into v_daily_revenues
  from public.payroll_store_revenues rev
  where rev.store_id = v_store_id
    and rev.revenue_date between v_start_date and v_end_date;

  select coalesce(jsonb_agg(jsonb_build_object(
    'as_of_date', inp.as_of_date,
    'input_mode', inp.input_mode,
    'manual_cumulative_amount', inp.manual_cumulative_amount
  ) order by inp.as_of_date asc), '[]'::jsonb)
  into v_revenue_inputs
  from public.payroll_store_revenue_inputs inp
  where inp.store_id = v_store_id
    and inp.as_of_date between v_start_date and v_end_date;

  if p_product_id is not null then
    select jsonb_build_object(
      'product_id', b.product_id,
      'count_unit', b.count_unit,
      'is_revenue_correlated', b.is_revenue_correlated,
      'expected_per_10k_revenue', b.expected_per_10k_revenue,
      'expected_daily_consumption', b.expected_daily_consumption,
      'min_ratio', b.min_ratio,
      'max_ratio', b.max_ratio,
      'critical_max_ratio', b.critical_max_ratio,
      'calibration_source', b.calibration_source,
      'calibration_note', b.calibration_note,
      'sample_periods', b.sample_periods,
      'calibrated_at', b.calibrated_at
    )
    into v_benchmark
    from public.inventory_product_benchmarks b
    where b.store_id = v_store_id
      and b.product_id = p_product_id
    limit 1;
  end if;

  return jsonb_build_object(
    'store_id', v_store_id,
    'reference_at', v_end_at,
    'product', v_product_json,
    'counts', v_counts,
    'arrivals', v_arrivals,
    'daily_revenues', v_daily_revenues,
    'revenue_inputs', v_revenue_inputs,
    'benchmark', v_benchmark
  );
end;
$$;

grant execute on function public.get_product_inventory_trend(uuid, uuid, text, integer, timestamptz) to authenticated;
