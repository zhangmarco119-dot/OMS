-- Inventory period analytics, rule-based anomaly calibration, and refactored
-- single-item AI analysis workbench.

create table if not exists public.inventory_ai_settings (
  singleton boolean primary key default true check (singleton),
  anomaly_alerts_enabled boolean not null default true,
  item_ai_analysis_enabled boolean not null default true,
  periodic_calibration_enabled boolean not null default false,
  calibration_cycle_interval integer not null default 4 check (calibration_cycle_interval between 1 and 24),
  min_calibration_days integer not null default 14 check (min_calibration_days between 3 and 180),
  updated_by uuid references public.profiles(id),
  updated_at timestamptz not null default now()
);

insert into public.inventory_ai_settings (singleton)
values (true)
on conflict (singleton) do nothing;

create table if not exists public.inventory_product_benchmarks (
  id uuid primary key default gen_random_uuid(),
  store_id uuid not null references public.stores(id) on delete cascade,
  product_id uuid not null references public.products(id) on delete cascade,
  count_unit text not null default '',
  is_revenue_correlated boolean not null default true,
  expected_per_10k_revenue numeric(14, 4),
  expected_daily_consumption numeric(14, 4),
  min_ratio numeric(8, 4) not null default 0.35 check (min_ratio >= 0 and min_ratio <= 1),
  max_ratio numeric(8, 4) not null default 1.85 check (max_ratio >= 1 and max_ratio <= 20),
  critical_max_ratio numeric(8, 4) not null default 2.80 check (critical_max_ratio >= 1.2 and critical_max_ratio <= 50),
  calibration_source text not null default 'script' check (calibration_source in ('script', 'ai', 'manual')),
  calibration_note text not null default '',
  sample_periods integer not null default 0,
  calibrated_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (store_id, product_id)
);

create index if not exists inventory_product_benchmarks_store_idx
  on public.inventory_product_benchmarks (store_id, product_id);

create table if not exists public.inventory_ai_calibration_runs (
  id uuid primary key default gen_random_uuid(),
  store_id uuid not null references public.stores(id) on delete cascade,
  trigger_type text not null check (trigger_type in ('manual', 'periodic')),
  status text not null check (status in ('succeeded', 'failed', 'skipped')),
  inventory_task_id uuid references public.tasks(id) on delete set null,
  cycles_since_last integer not null default 0,
  calibrated_count integer not null default 0,
  summary text not null default '',
  prompt_tokens integer,
  completion_tokens integer,
  total_tokens integer,
  model text,
  error_message text,
  created_by uuid references public.profiles(id),
  created_at timestamptz not null default now()
);

create index if not exists inventory_ai_calibration_runs_store_created_idx
  on public.inventory_ai_calibration_runs (store_id, created_at desc);

alter table public.inventory_ai_settings enable row level security;
alter table public.inventory_product_benchmarks enable row level security;
alter table public.inventory_ai_calibration_runs enable row level security;

drop policy if exists inventory_ai_settings_select_authenticated on public.inventory_ai_settings;
create policy inventory_ai_settings_select_authenticated
  on public.inventory_ai_settings for select to authenticated using (true);

drop policy if exists inventory_product_benchmarks_select_store on public.inventory_product_benchmarks;
create policy inventory_product_benchmarks_select_store
  on public.inventory_product_benchmarks for select to authenticated
  using (public.has_store_access(store_id));

drop policy if exists inventory_ai_calibration_runs_select_admin on public.inventory_ai_calibration_runs;
create policy inventory_ai_calibration_runs_select_admin
  on public.inventory_ai_calibration_runs for select to authenticated
  using (public.current_user_role() = 'admin' and public.has_store_access(store_id));

-- Disable legacy multi-workflow AI auto-review so only inventory item analytics
-- and periodic inventory rule calibration consume tokens.
do $$
begin
  if to_regclass('private.ai_review_settings') is not null then
    update private.ai_review_settings
    set global_enabled = false,
        auto_run_enabled = false
    where singleton;
  end if;
end;
$$;

-- 1. Settings read/write RPCs
create or replace function public.get_inventory_ai_settings()
returns jsonb
language plpgsql
security definer
set search_path = public, private
stable
as $$
declare
  v_settings public.inventory_ai_settings%rowtype;
  v_has_key boolean := false;
  v_role text;
begin
  if auth.uid() is null then
    raise exception 'authentication required' using errcode = '42501';
  end if;
  v_role := public.current_user_role();
  select * into v_settings from public.inventory_ai_settings where singleton;
  if to_regclass('private.ai_provider_config') is not null then
    select (api_key is not null and btrim(api_key) <> '') into v_has_key
    from private.ai_provider_config
    where singleton;
  end if;
  return jsonb_build_object(
    'anomaly_alerts_enabled', coalesce(v_settings.anomaly_alerts_enabled, true),
    'item_ai_analysis_enabled', coalesce(v_settings.item_ai_analysis_enabled, true),
    'periodic_calibration_enabled', coalesce(v_settings.periodic_calibration_enabled, false),
    'calibration_cycle_interval', coalesce(v_settings.calibration_cycle_interval, 4),
    'min_calibration_days', coalesce(v_settings.min_calibration_days, 14),
    'api_key_configured', case when v_role = 'admin' then coalesce(v_has_key, false) else false end,
    'updated_at', v_settings.updated_at
  );
end;
$$;

create or replace function public.admin_save_inventory_ai_settings(
  p_anomaly_alerts_enabled boolean,
  p_item_ai_analysis_enabled boolean,
  p_periodic_calibration_enabled boolean,
  p_calibration_cycle_interval integer default 4,
  p_min_calibration_days integer default 14
)
returns jsonb
language plpgsql
security definer
set search_path = public, private
as $$
begin
  if public.current_user_role() <> 'admin' then
    raise exception 'administrator role required' using errcode = '42501';
  end if;
  if p_calibration_cycle_interval is null or p_calibration_cycle_interval not between 1 and 24 then
    raise exception 'calibration cycle interval must be between 1 and 24' using errcode = '22023';
  end if;
  if p_min_calibration_days is null or p_min_calibration_days not between 3 and 180 then
    raise exception 'min calibration days must be between 3 and 180' using errcode = '22023';
  end if;

  insert into public.inventory_ai_settings (
    singleton,
    anomaly_alerts_enabled,
    item_ai_analysis_enabled,
    periodic_calibration_enabled,
    calibration_cycle_interval,
    min_calibration_days,
    updated_by,
    updated_at
  )
  values (
    true,
    coalesce(p_anomaly_alerts_enabled, true),
    coalesce(p_item_ai_analysis_enabled, true),
    coalesce(p_periodic_calibration_enabled, false),
    p_calibration_cycle_interval,
    p_min_calibration_days,
    auth.uid(),
    now()
  )
  on conflict (singleton) do update set
    anomaly_alerts_enabled = excluded.anomaly_alerts_enabled,
    item_ai_analysis_enabled = excluded.item_ai_analysis_enabled,
    periodic_calibration_enabled = excluded.periodic_calibration_enabled,
    calibration_cycle_interval = excluded.calibration_cycle_interval,
    min_calibration_days = excluded.min_calibration_days,
    updated_by = excluded.updated_by,
    updated_at = excluded.updated_at;

  return public.get_inventory_ai_settings();
end;
$$;

-- 2. Store-scoped period context RPC (works for staff, managers, and admins via
--    security definer + has_store_access so cross-staff prior counts are never hidden).
create or replace function public.get_inventory_period_context(
  p_store_id uuid,
  p_task_id uuid default null,
  p_reference_at timestamptz default null
)
returns jsonb
language plpgsql
security definer
set search_path = public, private
stable
as $$
declare
  v_task public.tasks%rowtype;
  v_end_at timestamptz;
  v_window_start timestamptz;
  v_earliest_date date;
  v_end_date date;
  v_prior_counts jsonb;
  v_arrivals jsonb;
  v_daily_revenues jsonb;
  v_revenue_inputs jsonb;
  v_benchmarks jsonb;
  v_settings jsonb;
  v_store_prev_submitted_at timestamptz;
begin
  if auth.uid() is null or not public.has_store_access(p_store_id) then
    raise exception 'store access required' using errcode = '42501';
  end if;

  if p_task_id is not null then
    select * into v_task
    from public.tasks
    where id = p_task_id
      and store_id = p_store_id
      and task_type = 'inventory';
  end if;

  v_end_at := coalesce(v_task.submitted_at, p_reference_at, now());
  v_end_date := (v_end_at at time zone 'Asia/Shanghai')::date;

  -- Most recent prior submitted inventory of this store (fallback baseline anchor)
  select max(prior.submitted_at) into v_store_prev_submitted_at
  from public.tasks prior
  where prior.store_id = p_store_id
    and prior.task_type = 'inventory'
    and prior.status = 'submitted'
    and (p_task_id is null or prior.id <> p_task_id)
    and (v_task.linked_v2_task_id is null or prior.linked_v2_task_id is distinct from v_task.linked_v2_task_id)
    and prior.submitted_at < v_end_at;

  -- Up to 5 most recent valid prior submitted counts per product (and extra item name)
  with ranked_prior as (
    select
      ti.product_id,
      coalesce(ti.product_snapshot ->> 'name', '') as product_name,
      coalesce(ti.product_snapshot ->> 'spec', '') as spec,
      coalesce(ti.product_snapshot ->> 'count_unit', '') as count_unit,
      ti.quantity,
      ti.status as item_status,
      t.id as task_id,
      t.submitted_at,
      coalesce(p.display_name, '') as submitter_name,
      row_number() over (
        partition by coalesce(ti.product_id::text, 'name:' || lower(btrim(coalesce(ti.product_snapshot ->> 'name', ''))))
        order by t.submitted_at desc, t.id desc
      ) as rn
    from public.tasks t
    join public.task_items ti on ti.task_id = t.id
    left join public.profiles p on p.id = t.created_by
    where t.store_id = p_store_id
      and t.task_type = 'inventory'
      and t.status = 'submitted'
      and (p_task_id is null or t.id <> p_task_id)
      and (v_task.linked_v2_task_id is null or t.linked_v2_task_id is distinct from v_task.linked_v2_task_id)
      and t.submitted_at < v_end_at
      and ti.quantity is not null
      and ti.status <> 'no_order_needed'
  )
  select
    coalesce(jsonb_agg(jsonb_build_object(
      'product_id', product_id,
      'product_name', product_name,
      'spec', spec,
      'count_unit', count_unit,
      'quantity', quantity,
      'task_id', task_id,
      'submitted_at', submitted_at,
      'submitter_name', submitter_name,
      'rank', rn
    ) order by submitted_at desc), '[]'::jsonb),
    coalesce(min(submitted_at), v_end_at - interval '60 days')
  into v_prior_counts, v_window_start
  from ranked_prior
  where rn <= 5;

  v_window_start := greatest(v_window_start, v_end_at - interval '180 days');
  v_earliest_date := ((v_window_start - interval '65 days') at time zone 'Asia/Shanghai')::date;

  -- All effective arrivals in the window (exclude drafts and voided reports)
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
  where r.store_id = p_store_id
    and r.status in ('submitted', 'viewed')
    and coalesce((r.arrival_date + r.arrival_time) at time zone 'Asia/Shanghai', r.submitted_at) > (v_window_start - interval '1 day')
    and coalesce((r.arrival_date + r.arrival_time) at time zone 'Asia/Shanghai', r.submitted_at) <= v_end_at;

  -- Store daily revenues and manual monthly cumulative inputs for revenue correlation
  select coalesce(jsonb_agg(jsonb_build_object(
    'revenue_date', rev.revenue_date,
    'confirmed_amount', rev.confirmed_amount,
    'source', rev.source
  ) order by rev.revenue_date asc), '[]'::jsonb)
  into v_daily_revenues
  from public.payroll_store_revenues rev
  where rev.store_id = p_store_id
    and rev.revenue_date between v_earliest_date and v_end_date;

  select coalesce(jsonb_agg(jsonb_build_object(
    'as_of_date', inp.as_of_date,
    'input_mode', inp.input_mode,
    'manual_cumulative_amount', inp.manual_cumulative_amount
  ) order by inp.as_of_date asc), '[]'::jsonb)
  into v_revenue_inputs
  from public.payroll_store_revenue_inputs inp
  where inp.store_id = p_store_id
    and inp.as_of_date between v_earliest_date and v_end_date;

  select coalesce(jsonb_agg(jsonb_build_object(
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
  )), '[]'::jsonb)
  into v_benchmarks
  from public.inventory_product_benchmarks b
  where b.store_id = p_store_id;

  v_settings := public.get_inventory_ai_settings();

  return jsonb_build_object(
    'store_id', p_store_id,
    'task_id', p_task_id,
    'reference_at', v_end_at,
    'store_prev_submitted_at', v_store_prev_submitted_at,
    'prior_counts', v_prior_counts,
    'arrivals', v_arrivals,
    'daily_revenues', v_daily_revenues,
    'revenue_inputs', v_revenue_inputs,
    'benchmarks', v_benchmarks,
    'settings', v_settings
  );
end;
$$;

-- 3. Deep item context RPC for interactive AI follow-up automatic data extraction
create or replace function public.admin_get_inventory_item_deep_context(
  p_store_id uuid,
  p_product_id uuid default null,
  p_task_id uuid default null,
  p_scope text default 'history_inventories',
  p_product_name text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
stable
as $$
declare
  v_ref_at timestamptz;
  v_name_norm text;
  v_end_date date;
  v_payload jsonb := '{}'::jsonb;
begin
  if current_user <> 'service_role' and (public.current_user_role() <> 'admin' or not public.has_store_access(p_store_id)) then
    raise exception 'administrator store access required' using errcode = '42501';
  end if;

  if p_task_id is not null then
    select coalesce(submitted_at, now()) into v_ref_at
    from public.tasks
    where id = p_task_id and store_id = p_store_id;
  end if;
  v_ref_at := coalesce(v_ref_at, now());
  v_end_date := (v_ref_at at time zone 'Asia/Shanghai')::date;

  if p_product_name is not null and btrim(p_product_name) <> '' then
    v_name_norm := lower(btrim(p_product_name));
  elsif p_product_id is not null then
    select lower(btrim(name)) into v_name_norm from public.products where id = p_product_id;
  end if;

  if p_scope = 'history_inventories' then
    select jsonb_build_object(
      'scope', 'history_inventories',
      'records', coalesce((
        select jsonb_agg(row_data order by submitted_at desc)
        from (
          select
            t.submitted_at,
            jsonb_build_object(
              'task_id', t.id,
              'submitted_at', t.submitted_at,
              'submitter', coalesce(pr.display_name, ''),
              'quantity', ti.quantity,
              'status', ti.status,
              'count_unit', coalesce(ti.product_snapshot ->> 'count_unit', ''),
              'spec', coalesce(ti.product_snapshot ->> 'spec', ''),
              'staff_note', ti.staff_note
            ) as row_data
          from public.tasks t
          join public.task_items ti on ti.task_id = t.id
          left join public.profiles pr on pr.id = t.created_by
          where t.store_id = p_store_id
            and t.task_type = 'inventory'
            and t.status = 'submitted'
            and t.submitted_at <= v_ref_at
            and (
              (p_product_id is not null and ti.product_id = p_product_id)
              or (v_name_norm is not null and lower(btrim(coalesce(ti.product_snapshot ->> 'name', ''))) = v_name_norm)
            )
          order by t.submitted_at desc
          limit 12
        ) sub
      ), '[]'::jsonb)
    ) into v_payload;

  elsif p_scope = 'arrival_details' then
    select jsonb_build_object(
      'scope', 'arrival_details',
      'records', coalesce((
        select jsonb_agg(row_data order by arrival_date desc, arrival_time desc nulls last)
        from (
          select
            r.arrival_date,
            r.arrival_time,
            jsonb_build_object(
              'report_no', r.report_no,
              'status', r.status,
              'arrival_date', r.arrival_date,
              'arrival_time', r.arrival_time,
              'submitted_at', r.submitted_at,
              'reporter', r.reporter_name_snapshot,
              'carrier', r.carrier_name,
              'product_name', i.product_name_snapshot,
              'quantity', i.quantity,
              'unit', i.unit,
              'item_note', i.note,
              'report_note', r.note,
              'void_reason', r.void_reason
            ) as row_data
          from public.arrival_reports r
          join public.arrival_report_items i on i.report_id = r.id
          where r.store_id = p_store_id
            and r.status in ('submitted', 'viewed', 'voided')
            and r.arrival_date between (v_end_date - 60) and v_end_date
            and (
              (p_product_id is not null and i.product_id = p_product_id)
              or (v_name_norm is not null and lower(btrim(i.product_name_snapshot)) = v_name_norm)
            )
          order by r.arrival_date desc, r.arrival_time desc nulls last
          limit 30
        ) sub
      ), '[]'::jsonb)
    ) into v_payload;

  elsif p_scope = 'daily_revenue_and_sales' then
    select jsonb_build_object(
      'scope', 'daily_revenue_and_sales',
      'daily_revenues', coalesce((
        select jsonb_agg(jsonb_build_object(
          'date', rev.revenue_date,
          'amount', rev.confirmed_amount,
          'source', rev.source
        ) order by rev.revenue_date desc)
        from public.payroll_store_revenues rev
        where rev.store_id = p_store_id
          and rev.revenue_date between (v_end_date - 45) and v_end_date
      ), '[]'::jsonb),
      'manual_revenue_inputs', coalesce((
        select jsonb_agg(jsonb_build_object(
          'as_of_date', inp.as_of_date,
          'mode', inp.input_mode,
          'cumulative_amount', inp.manual_cumulative_amount
        ) order by inp.as_of_date desc)
        from public.payroll_store_revenue_inputs inp
        where inp.store_id = p_store_id
          and inp.as_of_date between (v_end_date - 90) and v_end_date
      ), '[]'::jsonb),
      'recent_pos_ticket_stats', coalesce((
        select jsonb_agg(jsonb_build_object(
          'date', t.revenue_date,
          'ticket_count', count(*),
          'net_amount', round(sum(case when t.ticket_type = 'SELL_RETURN' then -t.total_amount else t.total_amount end), 2)
        ) order by t.revenue_date desc)
        from public.pos_sales_tickets t
        where t.store_id = p_store_id
          and not t.invalid
          and t.revenue_date between (v_end_date - 30) and v_end_date
        group by t.revenue_date
      ), '[]'::jsonb)
    ) into v_payload;

  elsif p_scope = 'product_changes_and_orders' then
    select jsonb_build_object(
      'scope', 'product_changes_and_orders',
      'feedback_changes', coalesce((
        select jsonb_agg(jsonb_build_object(
          'created_at', f.created_at,
          'feedback_type', f.feedback_type,
          'status', f.status,
          'original_snapshot', f.original_snapshot,
          'suggested_changes', f.suggested_changes,
          'note', f.note
        ) order by f.created_at desc)
        from (
          select * from public.product_feedback
          where store_id = p_store_id
            and (p_product_id is not null and product_id = p_product_id)
          order by created_at desc
          limit 10
        ) f
      ), '[]'::jsonb),
      'recent_orders', coalesce((
        select jsonb_agg(jsonb_build_object(
          'submitted_at', t.submitted_at,
          'quantity', ti.quantity,
          'status', ti.status,
          'count_unit', coalesce(ti.product_snapshot ->> 'count_unit', ''),
          'staff_note', ti.staff_note
        ) order by t.submitted_at desc)
        from (
          select t.submitted_at, ti.quantity, ti.status, ti.product_snapshot, ti.staff_note
          from public.tasks t
          join public.task_items ti on ti.task_id = t.id
          where t.store_id = p_store_id
            and t.task_type = 'order'
            and t.status = 'submitted'
            and t.submitted_at <= v_ref_at
            and (
              (p_product_id is not null and ti.product_id = p_product_id)
              or (v_name_norm is not null and lower(btrim(coalesce(ti.product_snapshot ->> 'name', ''))) = v_name_norm)
            )
          order by t.submitted_at desc
          limit 10
        ) sub(submitted_at, quantity, status, product_snapshot, staff_note)
      ), '[]'::jsonb)
    ) into v_payload;
  else
    raise exception 'unsupported deep context scope: %', p_scope using errcode = '22023';
  end if;

  return v_payload;
end;
$$;

-- 4. Calibration overview & persistence RPCs
create or replace function public.admin_get_inventory_calibration_overview(p_store_id uuid default null)
returns jsonb
language plpgsql
security definer
set search_path = public
stable
as $$
declare
  v_settings public.inventory_ai_settings%rowtype;
begin
  if public.current_user_role() <> 'admin' then
    raise exception 'administrator role required' using errcode = '42501';
  end if;
  select * into v_settings from public.inventory_ai_settings where singleton;

  return jsonb_build_object(
    'settings', public.get_inventory_ai_settings(),
    'stores', coalesce((
      select jsonb_agg(jsonb_build_object(
        'store_id', s.id,
        'store_name', s.name,
        'benchmark_count', (
          select count(*)::integer from public.inventory_product_benchmarks b where b.store_id = s.id
        ),
        'ai_benchmark_count', (
          select count(*)::integer from public.inventory_product_benchmarks b where b.store_id = s.id and b.calibration_source = 'ai'
        ),
        'last_calibrated_at', last_run.created_at,
        'last_summary', coalesce(last_run.summary, ''),
        'last_status', last_run.status,
        'cycles_since_last', (
          select count(*)::integer
          from public.tasks t
          where t.store_id = s.id
            and t.task_type = 'inventory'
            and t.status = 'submitted'
            and not t.inventory_recount_only
            and (last_run.created_at is null or t.submitted_at > last_run.created_at)
        ),
        'total_tokens_used', coalesce((
          select sum(coalesce(r.total_tokens, 0))::integer
          from public.inventory_ai_calibration_runs r
          where r.store_id = s.id
        ), 0)
      ) order by s.name)
      from public.stores s
      left join lateral (
        select r.created_at, r.summary, r.status
        from public.inventory_ai_calibration_runs r
        where r.store_id = s.id and r.status = 'succeeded'
        order by r.created_at desc
        limit 1
      ) last_run on true
      where s.is_active
        and public.has_store_access(s.id)
        and (p_store_id is null or s.id = p_store_id)
    ), '[]'::jsonb),
    'recent_runs', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', r.id,
        'store_id', r.store_id,
        'store_name', s.name,
        'trigger_type', r.trigger_type,
        'status', r.status,
        'calibrated_count', r.calibrated_count,
        'summary', r.summary,
        'total_tokens', r.total_tokens,
        'model', r.model,
        'error_message', r.error_message,
        'created_at', r.created_at
      ) order by r.created_at desc)
      from (
        select *
        from public.inventory_ai_calibration_runs r
        where public.has_store_access(r.store_id)
          and (p_store_id is null or r.store_id = p_store_id)
        order by r.created_at desc
        limit 15
      ) r
      join public.stores s on s.id = r.store_id
    ), '[]'::jsonb)
  );
end;
$$;

create or replace function public.service_save_inventory_benchmarks(
  p_store_id uuid,
  p_trigger_type text,
  p_status text,
  p_benchmarks jsonb,
  p_summary text default '',
  p_model text default null,
  p_prompt_tokens integer default null,
  p_completion_tokens integer default null,
  p_total_tokens integer default null,
  p_error_message text default null,
  p_inventory_task_id uuid default null,
  p_cycles_since_last integer default 0,
  p_actor_id uuid default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_entry jsonb;
  v_product_id uuid;
  v_saved_count integer := 0;
  v_run_id uuid;
begin
  if p_status = 'succeeded' and jsonb_typeof(p_benchmarks) = 'array' then
    for v_entry in select * from jsonb_array_elements(p_benchmarks) loop
      begin
        v_product_id := (v_entry ->> 'product_id')::uuid;
      exception when others then
        continue;
      end;
      if not exists (
        select 1 from public.products where id = v_product_id and store_id = p_store_id
      ) then
        continue;
      end if;

      insert into public.inventory_product_benchmarks (
        store_id,
        product_id,
        count_unit,
        is_revenue_correlated,
        expected_per_10k_revenue,
        expected_daily_consumption,
        min_ratio,
        max_ratio,
        critical_max_ratio,
        calibration_source,
        calibration_note,
        sample_periods,
        calibrated_at,
        updated_at
      )
      values (
        p_store_id,
        v_product_id,
        coalesce(nullif(btrim(v_entry ->> 'count_unit'), ''), ''),
        coalesce((v_entry ->> 'is_revenue_correlated')::boolean, true),
        case when (v_entry ->> 'expected_per_10k_revenue') is not null then greatest(0, (v_entry ->> 'expected_per_10k_revenue')::numeric) else null end,
        case when (v_entry ->> 'expected_daily_consumption') is not null then greatest(0, (v_entry ->> 'expected_daily_consumption')::numeric) else null end,
        least(1, greatest(0, coalesce((v_entry ->> 'min_ratio')::numeric, 0.35))),
        least(20, greatest(1, coalesce((v_entry ->> 'max_ratio')::numeric, 1.85))),
        least(50, greatest(1.2, coalesce((v_entry ->> 'critical_max_ratio')::numeric, 2.80))),
        'ai',
        left(coalesce(v_entry ->> 'calibration_note', ''), 240),
        greatest(0, coalesce((v_entry ->> 'sample_periods')::integer, 0)),
        now(),
        now()
      )
      on conflict (store_id, product_id) do update set
        count_unit = excluded.count_unit,
        is_revenue_correlated = excluded.is_revenue_correlated,
        expected_per_10k_revenue = excluded.expected_per_10k_revenue,
        expected_daily_consumption = excluded.expected_daily_consumption,
        min_ratio = excluded.min_ratio,
        max_ratio = excluded.max_ratio,
        critical_max_ratio = excluded.critical_max_ratio,
        calibration_source = 'ai',
        calibration_note = excluded.calibration_note,
        sample_periods = excluded.sample_periods,
        calibrated_at = now(),
        updated_at = now();

      v_saved_count := v_saved_count + 1;
    end loop;
  end if;

  insert into public.inventory_ai_calibration_runs (
    store_id,
    trigger_type,
    status,
    inventory_task_id,
    cycles_since_last,
    calibrated_count,
    summary,
    prompt_tokens,
    completion_tokens,
    total_tokens,
    model,
    error_message,
    created_by
  )
  values (
    p_store_id,
    p_trigger_type,
    p_status,
    p_inventory_task_id,
    coalesce(p_cycles_since_last, 0),
    v_saved_count,
    left(coalesce(p_summary, ''), 500),
    p_prompt_tokens,
    p_completion_tokens,
    p_total_tokens,
    p_model,
    left(coalesce(p_error_message, ''), 500),
    p_actor_id
  )
  returning id into v_run_id;

  return jsonb_build_object(
    'run_id', v_run_id,
    'calibrated_count', v_saved_count,
    'status', p_status
  );
end;
$$;

revoke all on function public.get_inventory_ai_settings(),
  public.admin_save_inventory_ai_settings(boolean, boolean, boolean, integer, integer),
  public.get_inventory_period_context(uuid, uuid, timestamptz),
  public.admin_get_inventory_item_deep_context(uuid, uuid, uuid, text, text),
  public.admin_get_inventory_calibration_overview(uuid),
  public.service_save_inventory_benchmarks(uuid, text, text, jsonb, text, text, integer, integer, integer, text, uuid, integer, uuid)
from public, anon, authenticated;

grant execute on function public.get_inventory_ai_settings(),
  public.admin_save_inventory_ai_settings(boolean, boolean, boolean, integer, integer),
  public.get_inventory_period_context(uuid, uuid, timestamptz),
  public.admin_get_inventory_item_deep_context(uuid, uuid, uuid, text, text),
  public.admin_get_inventory_calibration_overview(uuid)
to authenticated;

grant execute on function public.service_save_inventory_benchmarks(uuid, text, text, jsonb, text, text, integer, integer, integer, text, uuid, integer, uuid),
  public.admin_get_inventory_item_deep_context(uuid, uuid, uuid, text, text)
to service_role;
