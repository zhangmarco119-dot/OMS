-- Inventory & Procurement Data-Quality Closed Loop (StoreHub v3.0.102)
-- 1. Optional vision model config for order-screenshot parsing (门店管家 6天 / 电商 4天)
-- 2. Procurement tracking settings & in-transit monitoring with auto-reconciliation and overdue resolution
-- 3. Order request confirmation, optional order quantities, and order-originated product creation requests
-- 4. Inventory live-check anomaly resolutions, dirty-data baseline isolation, and silent automatic performance deductions

-- ============================================================================
-- 1. Extend private.ai_provider_config with optional Vision model fields
-- ============================================================================
alter table private.ai_provider_config
  add column if not exists vision_base_url text,
  add column if not exists vision_model text,
  add column if not exists vision_api_key text;

create or replace function public.admin_get_ai_provider_config()
returns jsonb
language plpgsql
security definer
set search_path = public, private
stable
as $$
declare
  v_config private.ai_provider_config%rowtype;
begin
  if public.current_user_role() <> 'admin' then
    raise exception 'administrator role required' using errcode = '42501';
  end if;
  select * into v_config from private.ai_provider_config where singleton;
  return jsonb_build_object(
    'base_url', v_config.base_url,
    'model', v_config.model,
    'api_key_configured', v_config.api_key is not null,
    'api_key_last4', case when v_config.api_key is null then null else right(v_config.api_key, 4) end,
    'configured_at', v_config.configured_at,
    'vision_base_url', v_config.vision_base_url,
    'vision_model', v_config.vision_model,
    'vision_api_key_configured', v_config.vision_api_key is not null,
    'vision_api_key_last4', case when v_config.vision_api_key is null then null else right(v_config.vision_api_key, 4) end
  );
end;
$$;

create or replace function public.admin_save_ai_vision_config(
  p_vision_base_url text default null,
  p_vision_model text default null,
  p_vision_api_key text default null,
  p_clear_vision_api_key boolean default false,
  p_clear_all boolean default false
)
returns jsonb
language plpgsql
security definer
set search_path = public, private
as $$
declare
  v_base text;
  v_model text;
  v_key text;
begin
  if public.current_user_role() <> 'admin' then
    raise exception 'administrator role required' using errcode = '42501';
  end if;

  if coalesce(p_clear_all, false) then
    update private.ai_provider_config
    set vision_base_url = null,
        vision_model = null,
        vision_api_key = null,
        configured_by = auth.uid(),
        updated_at = now()
    where singleton;
    return public.admin_get_ai_provider_config();
  end if;

  v_base := nullif(btrim(coalesce(p_vision_base_url, '')), '');
  v_model := nullif(btrim(coalesce(p_vision_model, '')), '');

  if v_base is not null and v_base !~ '^https://[A-Za-z0-9.-]+(:[0-9]+)?(/[^?#]*)?/?$' then
    raise exception 'invalid vision AI base URL' using errcode = '22023';
  end if;

  if coalesce(p_clear_vision_api_key, false) then
    v_key := null;
  elsif p_vision_api_key is not null and nullif(btrim(p_vision_api_key), '') is not null then
    v_key := btrim(p_vision_api_key);
    if char_length(v_key) not between 12 and 300
      or v_key !~ '^[A-Za-z0-9._-]+$' then
      raise exception 'vision API key format is invalid' using errcode = '22023';
    end if;
  else
    select vision_api_key into v_key from private.ai_provider_config where singleton;
  end if;

  update private.ai_provider_config
  set vision_base_url = v_base,
      vision_model = v_model,
      vision_api_key = v_key,
      configured_by = auth.uid(),
      updated_at = now()
  where singleton;

  return public.admin_get_ai_provider_config();
end;
$$;

create or replace function public.service_get_ai_provider_config()
returns jsonb
language plpgsql
security definer
set search_path = public, private
stable
as $$
declare
  v_config private.ai_provider_config%rowtype;
begin
  select * into v_config from private.ai_provider_config where singleton;
  return jsonb_build_object(
    'base_url', v_config.base_url,
    'api_key', v_config.api_key,
    'model', v_config.model,
    'vision_base_url', v_config.vision_base_url,
    'vision_api_key', v_config.vision_api_key,
    'vision_model', v_config.vision_model
  );
end;
$$;

revoke all on function public.admin_save_ai_vision_config(text, text, text, boolean, boolean) from public, anon, authenticated;
grant execute on function public.admin_save_ai_vision_config(text, text, text, boolean, boolean) to authenticated;

-- ============================================================================
-- 2. Procurement & Inventory Closed-Loop Settings
-- ============================================================================
create table if not exists public.procurement_tracking_settings (
  singleton boolean primary key default true check (singleton),
  default_in_transit_days integer not null default 4 check (default_in_transit_days between 1 and 30),
  mendian_guanjia_in_transit_days integer not null default 6 check (mendian_guanjia_in_transit_days between 1 and 30),
  delay_extension_days integer not null default 2 check (delay_extension_days between 1 and 14),
  max_delay_extensions integer not null default 1 check (max_delay_extensions between 0 and 3),
  auto_penalty_enabled boolean not null default true,
  monthly_penalty_cap numeric(5, 2) not null default 10.00 check (monthly_penalty_cap between 1 and 15),
  updated_by uuid references public.profiles(id),
  updated_at timestamptz not null default now()
);

insert into public.procurement_tracking_settings (singleton)
values (true)
on conflict (singleton) do nothing;

alter table public.procurement_tracking_settings enable row level security;

drop policy if exists procurement_tracking_settings_select_auth on public.procurement_tracking_settings;
create policy procurement_tracking_settings_select_auth
  on public.procurement_tracking_settings for select to authenticated using (true);

create or replace function public.get_procurement_tracking_settings()
returns jsonb
language plpgsql
security definer
set search_path = public
stable
as $$
declare
  v_row public.procurement_tracking_settings%rowtype;
begin
  if auth.uid() is null then
    raise exception 'authentication required' using errcode = '42501';
  end if;
  select * into v_row from public.procurement_tracking_settings where singleton;
  return jsonb_build_object(
    'default_in_transit_days', coalesce(v_row.default_in_transit_days, 4),
    'mendian_guanjia_in_transit_days', coalesce(v_row.mendian_guanjia_in_transit_days, 6),
    'delay_extension_days', coalesce(v_row.delay_extension_days, 2),
    'max_delay_extensions', coalesce(v_row.max_delay_extensions, 1),
    'auto_penalty_enabled', coalesce(v_row.auto_penalty_enabled, true),
    'monthly_penalty_cap', coalesce(v_row.monthly_penalty_cap, 10.00),
    'updated_at', v_row.updated_at
  );
end;
$$;

create or replace function public.admin_save_procurement_tracking_settings(
  p_default_in_transit_days integer default 4,
  p_mendian_guanjia_in_transit_days integer default 6,
  p_delay_extension_days integer default 2,
  p_max_delay_extensions integer default 1,
  p_auto_penalty_enabled boolean default true,
  p_monthly_penalty_cap numeric default 10.00
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
begin
  if public.current_user_role() <> 'admin' then
    raise exception 'administrator role required' using errcode = '42501';
  end if;
  if p_default_in_transit_days not between 1 and 30 then
    raise exception '普通/电商默认在途天数须在 1 至 30 天之间' using errcode = '22023';
  end if;
  if p_mendian_guanjia_in_transit_days not between 1 and 30 then
    raise exception '门店管家在途天数须在 1 至 30 天之间' using errcode = '22023';
  end if;
  if p_delay_extension_days not between 1 and 14 then
    raise exception '物流延迟顺延天数须在 1 至 14 天之间' using errcode = '22023';
  end if;
  if p_max_delay_extensions not between 0 and 3 then
    raise exception '最多顺延次数须在 0 至 3 次之间' using errcode = '22023';
  end if;
  if p_monthly_penalty_cap < 1 or p_monthly_penalty_cap > 15 then
    raise exception '单员工月度扣分上限须在 1 至 15 分之间' using errcode = '22023';
  end if;

  insert into public.procurement_tracking_settings (
    singleton,
    default_in_transit_days,
    mendian_guanjia_in_transit_days,
    delay_extension_days,
    max_delay_extensions,
    auto_penalty_enabled,
    monthly_penalty_cap,
    updated_by,
    updated_at
  ) values (
    true,
    p_default_in_transit_days,
    p_mendian_guanjia_in_transit_days,
    p_delay_extension_days,
    p_max_delay_extensions,
    coalesce(p_auto_penalty_enabled, true),
    round(p_monthly_penalty_cap, 2),
    auth.uid(),
    now()
  )
  on conflict (singleton) do update set
    default_in_transit_days = excluded.default_in_transit_days,
    mendian_guanjia_in_transit_days = excluded.mendian_guanjia_in_transit_days,
    delay_extension_days = excluded.delay_extension_days,
    max_delay_extensions = excluded.max_delay_extensions,
    auto_penalty_enabled = excluded.auto_penalty_enabled,
    monthly_penalty_cap = excluded.monthly_penalty_cap,
    updated_by = excluded.updated_by,
    updated_at = excluded.updated_at;

  return public.get_procurement_tracking_settings();
end;
$$;

revoke all on function public.get_procurement_tracking_settings(),
  public.admin_save_procurement_tracking_settings(integer, integer, integer, integer, boolean, numeric)
from public, anon;
grant execute on function public.get_procurement_tracking_settings(),
  public.admin_save_procurement_tracking_settings(integer, integer, integer, integer, boolean, numeric)
to authenticated;

-- ============================================================================
-- 3. Extend tasks, task_items, and product_creation_requests
-- ============================================================================
alter table public.tasks
  add column if not exists order_review_status text not null default 'pending',
  add column if not exists order_reviewed_at timestamptz,
  add column if not exists order_reviewed_by uuid references public.profiles(id),
  add column if not exists order_review_note text,
  add column if not exists order_default_platform text not null default 'general';

do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conname = 'tasks_order_review_status_check' and conrelid = 'public.tasks'::regclass
  ) then
    alter table public.tasks
      add constraint tasks_order_review_status_check
      check (order_review_status in ('pending', 'confirmed'));
  end if;
  if not exists (
    select 1 from pg_constraint
    where conname = 'tasks_order_default_platform_check' and conrelid = 'public.tasks'::regclass
  ) then
    alter table public.tasks
      add constraint tasks_order_default_platform_check
      check (order_default_platform in ('general', 'mendian_guanjia', 'taobao_ecommerce', 'other'));
  end if;
end;
$$;

alter table public.task_items
  add column if not exists order_confirmed boolean,
  add column if not exists anomaly_severity text,
  add column if not exists anomaly_codes text[] not null default '{}'::text[],
  add column if not exists anomaly_reason_code text,
  add column if not exists anomaly_reason_note text,
  add column if not exists anomaly_resolved_at timestamptz,
  add column if not exists exclude_from_baseline boolean not null default false;

do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conname = 'task_items_anomaly_severity_check' and conrelid = 'public.task_items'::regclass
  ) then
    alter table public.task_items
      add constraint task_items_anomaly_severity_check
      check (anomaly_severity is null or anomaly_severity in ('normal', 'warning', 'critical'));
  end if;
end;
$$;

-- Allow product_creation_requests from order tasks as well as arrival reports
alter table public.product_creation_requests
  alter column report_id drop not null,
  alter column arrival_item_id drop not null;

alter table public.product_creation_requests
  add column if not exists source_type text not null default 'arrival',
  add column if not exists task_id uuid references public.tasks(id) on delete cascade,
  add column if not exists task_item_id uuid references public.task_items(id) on delete cascade;

do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conname = 'product_creation_requests_source_type_check' and conrelid = 'public.product_creation_requests'::regclass
  ) then
    alter table public.product_creation_requests
      add constraint product_creation_requests_source_type_check
      check (source_type in ('arrival', 'order'));
  end if;
end;
$$;

create unique index if not exists product_creation_requests_task_item_uidx
  on public.product_creation_requests (task_id, task_item_id)
  where task_id is not null and task_item_id is not null;

-- Update manager_add_product_from_task: allow optional quantity for order tasks + optional category_code
drop function if exists public.manager_add_product_from_task(uuid, text, text, text, numeric, text, text);

create or replace function public.manager_add_product_from_task(
  p_task_id uuid,
  p_name text,
  p_spec text,
  p_count_unit text,
  p_quantity numeric default null,
  p_product_code text default null,
  p_note text default null,
  p_category_code text default 'other_food'
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_actor public.profiles%rowtype;
  v_task public.tasks%rowtype;
  v_product public.products%rowtype;
  v_task_item public.task_items%rowtype;
  v_feedback_id uuid;
  v_snapshot jsonb;
  v_product_sort integer;
  v_task_sort integer;
  v_category_code text;
begin
  select * into v_actor
  from public.profiles
  where id = auth.uid()
    and role = 'manager'
    and is_active = true;

  if not found then
    raise exception 'Only an active manager can add a store product from a task' using errcode = '42501';
  end if;

  if nullif(trim(p_name), '') is null
    or nullif(trim(p_spec), '') is null
    or nullif(trim(p_count_unit), '') is null then
    raise exception 'Product name, spec, and unit are required' using errcode = '22023';
  end if;

  select * into v_task
  from public.tasks
  where id = p_task_id
    and created_by = auth.uid()
    and store_id = v_actor.store_id
    and status <> 'submitted'
  for update;

  if not found then
    raise exception 'Editable task not found' using errcode = 'P0002';
  end if;

  if v_task.task_type = 'inventory' and (p_quantity is null or p_quantity < 0) then
    raise exception 'Quantity must be a non-negative number' using errcode = '22023';
  end if;
  if p_quantity is not null and p_quantity < 0 then
    raise exception 'Quantity must be a non-negative number' using errcode = '22023';
  end if;

  v_category_code := coalesce(nullif(btrim(p_category_code), ''), 'other_food');
  if not exists (select 1 from public.product_categories where code = v_category_code) then
    v_category_code := 'other_food';
  end if;

  select coalesce(max(sort_order), 0) + 10
  into v_product_sort
  from public.products
  where store_id = v_actor.store_id;

  insert into public.products (store_id, name, spec, count_unit, category_code, product_code, sort_order, is_active)
  values (
    v_actor.store_id,
    trim(p_name),
    trim(p_spec),
    trim(p_count_unit),
    v_category_code,
    nullif(trim(p_product_code), ''),
    v_product_sort,
    true
  )
  returning * into v_product;

  v_snapshot := jsonb_build_object(
    'product_id', v_product.id,
    'name', v_product.name,
    'spec', v_product.spec,
    'count_unit', v_product.count_unit,
    'category_code', v_product.category_code,
    'product_code', v_product.product_code
  );

  select coalesce(max(sort_order), 0) + 10
  into v_task_sort
  from public.task_items
  where task_id = v_task.id;

  insert into public.task_items (
    task_id,
    store_id,
    product_id,
    product_snapshot,
    quantity,
    status,
    staff_note,
    is_extra_item,
    sort_order
  )
  values (
    v_task.id,
    v_actor.store_id,
    v_product.id,
    v_snapshot,
    p_quantity,
    'completed',
    nullif(trim(p_note), ''),
    true,
    v_task_sort
  )
  returning * into v_task_item;

  insert into public.product_feedback (
    store_id,
    task_item_id,
    product_id,
    feedback_type,
    original_snapshot,
    suggested_changes,
    note,
    created_by
  )
  values (
    v_actor.store_id,
    v_task_item.id,
    v_product.id,
    'new',
    v_snapshot,
    v_snapshot,
    nullif(trim(p_note), ''),
    auth.uid()
  )
  returning id into v_feedback_id;

  insert into public.audit_logs (store_id, actor_id, action, entity_table, entity_id, metadata)
  values (
    v_actor.store_id,
    auth.uid(),
    'manager_product_added',
    'products',
    v_product.id,
    jsonb_build_object('feedback_id', v_feedback_id, 'task_item_id', v_task_item.id, 'product', v_snapshot)
  );

  return jsonb_build_object(
    'product_id', v_product.id,
    'task_item_id', v_task_item.id,
    'feedback_id', v_feedback_id
  );
end;
$$;

revoke all on function public.manager_add_product_from_task(uuid, text, text, text, numeric, text, text, text) from public, anon;
grant execute on function public.manager_add_product_from_task(uuid, text, text, text, numeric, text, text, text) to authenticated;

-- ============================================================================
-- 4. In-Transit Procurement Tracking Table & Accountability Audit Table
-- ============================================================================
create table if not exists public.procurement_in_transit_items (
  id uuid primary key default gen_random_uuid(),
  store_id uuid not null references public.stores(id) on delete cascade,
  batch_key text not null,
  source_type text not null check (source_type in ('order_task', 'admin_screenshot', 'admin_manual')),
  source_platform text not null default 'general' check (source_platform in ('general', 'mendian_guanjia', 'taobao_ecommerce', 'other')),
  order_task_id uuid references public.tasks(id) on delete set null,
  order_task_item_id uuid references public.task_items(id) on delete set null,
  product_id uuid references public.products(id) on delete set null,
  product_code_snapshot text,
  product_name_snapshot text not null,
  spec_snapshot text not null default '',
  unit_snapshot text not null default '',
  ordered_quantity numeric(12, 3),
  ordered_at timestamptz not null default now(),
  ordered_by uuid references public.profiles(id),
  expected_days integer not null default 4 check (expected_days between 1 and 30),
  deadline_at timestamptz not null,
  delay_count integer not null default 0 check (delay_count >= 0),
  status text not null default 'in_transit' check (
    status in ('in_transit', 'received', 'overdue_pending', 'resolved_late_arrival', 'cancel_requested', 'cancelled')
  ),
  matched_arrival_report_id uuid references public.arrival_reports(id) on delete set null,
  matched_arrival_item_id uuid references public.arrival_report_items(id) on delete set null,
  received_at timestamptz,
  resolution_type text check (
    resolution_type is null or resolution_type in ('late_arrival_logged', 'late_arrival_confirmed', 'delayed', 'not_arrived_cancelled')
  ),
  resolution_note text,
  resolved_by uuid references public.profiles(id),
  resolved_at timestamptz,
  escalated_to_admin boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists procurement_in_transit_store_status_idx
  on public.procurement_in_transit_items (store_id, status, deadline_at asc);
create index if not exists procurement_in_transit_store_product_idx
  on public.procurement_in_transit_items (store_id, product_id, status, ordered_at asc);
create index if not exists procurement_in_transit_order_task_idx
  on public.procurement_in_transit_items (order_task_id);
create unique index if not exists procurement_in_transit_order_item_uidx
  on public.procurement_in_transit_items (order_task_item_id)
  where order_task_item_id is not null;

drop trigger if exists procurement_in_transit_touch_updated_at on public.procurement_in_transit_items;
create trigger procurement_in_transit_touch_updated_at
  before update on public.procurement_in_transit_items
  for each row execute function public.touch_updated_at();

alter table public.procurement_in_transit_items enable row level security;

drop policy if exists procurement_in_transit_select_store on public.procurement_in_transit_items;
create policy procurement_in_transit_select_store
  on public.procurement_in_transit_items for select to authenticated
  using (public.has_store_access(store_id));

create table if not exists public.inventory_accountability_records (
  id uuid primary key default gen_random_uuid(),
  store_id uuid not null references public.stores(id) on delete cascade,
  source_type text not null check (
    source_type in ('inventory_count_error', 'inventory_missed_arrival', 'in_transit_late_arrival')
  ),
  dedupe_key text not null unique,
  task_id uuid references public.tasks(id) on delete set null,
  in_transit_batch_key text,
  trigger_actor_id uuid references public.profiles(id),
  target_profile_id uuid not null references public.profiles(id) on delete cascade,
  responsibility_scope text not null check (responsibility_scope in ('counter', 'all_store_staff')),
  affected_item_count integer not null default 1 check (affected_item_count >= 1),
  affected_items jsonb not null default '[]'::jsonb,
  reason_summary text not null,
  computed_points numeric(5, 2) not null check (computed_points >= 0),
  applied_points numeric(5, 2) not null check (applied_points >= 0),
  penalty_id uuid references public.payroll_penalties(id) on delete set null,
  status text not null default 'applied' check (status in ('applied', 'waived', 'capped_zero')),
  admin_note text,
  reviewed_by uuid references public.profiles(id),
  reviewed_at timestamptz,
  event_date date not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists inventory_accountability_store_date_idx
  on public.inventory_accountability_records (store_id, event_date desc, created_at desc);
create index if not exists inventory_accountability_target_date_idx
  on public.inventory_accountability_records (target_profile_id, event_date desc);
create index if not exists inventory_accountability_task_idx
  on public.inventory_accountability_records (task_id);

drop trigger if exists inventory_accountability_touch_updated_at on public.inventory_accountability_records;
create trigger inventory_accountability_touch_updated_at
  before update on public.inventory_accountability_records
  for each row execute function public.touch_updated_at();

alter table public.inventory_accountability_records enable row level security;

-- Strictly admin-only read access so staff never see deduction tracking on inventory screens
drop policy if exists inventory_accountability_select_admin on public.inventory_accountability_records;
create policy inventory_accountability_select_admin
  on public.inventory_accountability_records for select to authenticated
  using (public.current_user_role() = 'admin' and public.has_store_access(store_id));

-- ============================================================================
-- 5. Internal Helper Functions for Accountability Deductions & Store Staff Scope
-- ============================================================================
create or replace function private.store_active_staff_profiles(p_store_id uuid)
returns table (profile_id uuid, display_name text)
language sql
security definer
set search_path = public
stable
as $$
  select distinct p.id as profile_id, p.display_name
  from public.profiles p
  left join public.profile_store_access psa on psa.profile_id = p.id
  where p.is_active = true
    and p.deleted_at is null
    and p.role in ('staff', 'manager')
    and (p.store_id = p_store_id or psa.store_id = p_store_id)
  order by p.display_name asc;
$$;

create or replace function private.apply_inventory_performance_deduction(
  p_store_id uuid,
  p_source_type text,
  p_dedupe_key text,
  p_task_id uuid,
  p_in_transit_batch_key text,
  p_trigger_actor_id uuid,
  p_target_profile_id uuid,
  p_responsibility_scope text,
  p_affected_item_count integer,
  p_affected_items jsonb,
  p_reason_summary text,
  p_computed_points numeric,
  p_event_date date
)
returns uuid
language plpgsql
security definer
set search_path = public, private
as $$
declare
  v_settings public.procurement_tracking_settings%rowtype;
  v_existing_id uuid;
  v_month_start date;
  v_month_end date;
  v_month_used numeric(7, 2) := 0;
  v_monthly_cap numeric(5, 2) := 10.00;
  v_applied numeric(5, 2) := 0;
  v_penalty_id uuid := null;
  v_penalty_creator uuid;
  v_record_id uuid;
  v_record_status text := 'applied';
begin
  if p_target_profile_id is null or coalesce(p_computed_points, 0) <= 0 then
    return null;
  end if;

  select id into v_existing_id
  from public.inventory_accountability_records
  where dedupe_key = p_dedupe_key;
  if v_existing_id is not null then
    return v_existing_id;
  end if;

  select * into v_settings from public.procurement_tracking_settings where singleton;
  if coalesce(v_settings.auto_penalty_enabled, true) = false then
    return null;
  end if;
  v_monthly_cap := coalesce(v_settings.monthly_penalty_cap, 10.00);

  v_month_start := date_trunc('month', p_event_date)::date;
  v_month_end := (date_trunc('month', p_event_date) + interval '1 month - 1 day')::date;

  select coalesce(sum(applied_points), 0)
  into v_month_used
  from public.inventory_accountability_records
  where target_profile_id = p_target_profile_id
    and status = 'applied'
    and event_date between v_month_start and v_month_end;

  v_applied := round(greatest(0, least(p_computed_points, v_monthly_cap - v_month_used)), 2);

  if v_applied > 0 then
    select id into v_penalty_creator
    from public.profiles
    where role = 'admin' and is_active = true and deleted_at is null
    order by created_at asc
    limit 1;
    v_penalty_creator := coalesce(v_penalty_creator, p_trigger_actor_id, p_target_profile_id);

    insert into public.payroll_penalties (
      profile_id,
      event_date,
      reason,
      amount,
      event_level,
      performance_deduction,
      status,
      created_by
    ) values (
      p_target_profile_id,
      p_event_date,
      p_reason_summary,
      0,
      'warning',
      v_applied,
      'active',
      v_penalty_creator
    )
    returning id into v_penalty_id;
    v_record_status := 'applied';
  else
    v_record_status := 'capped_zero';
  end if;

  insert into public.inventory_accountability_records (
    store_id,
    source_type,
    dedupe_key,
    task_id,
    in_transit_batch_key,
    trigger_actor_id,
    target_profile_id,
    responsibility_scope,
    affected_item_count,
    affected_items,
    reason_summary,
    computed_points,
    applied_points,
    penalty_id,
    status,
    event_date
  ) values (
    p_store_id,
    p_source_type,
    p_dedupe_key,
    p_task_id,
    p_in_transit_batch_key,
    p_trigger_actor_id,
    p_target_profile_id,
    p_responsibility_scope,
    greatest(1, coalesce(p_affected_item_count, 1)),
    coalesce(p_affected_items, '[]'::jsonb),
    p_reason_summary,
    round(p_computed_points, 2),
    v_applied,
    v_penalty_id,
    v_record_status,
    p_event_date
  )
  on conflict (dedupe_key) do nothing
  returning id into v_record_id;

  return v_record_id;
end;
$$;

-- ============================================================================
-- 6. Order Product Creation Requests & Updated Product Creation Review RPC
-- ============================================================================
create or replace function public.request_order_product_creation(
  p_task_id uuid,
  p_requests jsonb
)
returns setof public.product_creation_requests
language plpgsql
security definer
set search_path = public
as $$
declare
  v_task public.tasks%rowtype;
  v_entry jsonb;
  v_item public.task_items%rowtype;
  v_request public.product_creation_requests%rowtype;
  v_name text;
  v_spec text;
  v_unit text;
  v_cat text;
begin
  select * into v_task
  from public.tasks
  where id = p_task_id;

  if v_task.id is null
    or v_task.task_type <> 'order'
    or v_task.created_by <> auth.uid() then
    raise exception '只能为本人提交的订货申请创建目录外货品新增申请' using errcode = '42501';
  end if;

  for v_entry in
    select value from jsonb_array_elements(coalesce(p_requests, '[]'::jsonb))
  loop
    select * into v_item
    from public.task_items
    where id = (v_entry ->> 'task_item_id')::uuid
      and task_id = v_task.id
      and product_id is null;

    if v_item.id is null then
      raise exception '未匹配的订货目录外明细不存在' using errcode = '22023';
    end if;

    v_name := btrim(coalesce(v_entry ->> 'name', v_item.product_snapshot ->> 'name', ''));
    v_spec := btrim(coalesce(v_entry ->> 'spec', v_entry ->> 'specification', v_item.product_snapshot ->> 'spec', ''));
    v_unit := btrim(coalesce(v_entry ->> 'count_unit', v_item.product_snapshot ->> 'count_unit', ''));
    v_cat := btrim(coalesce(v_entry ->> 'category_code', v_item.product_snapshot ->> 'category_code', 'other_food'));

    if v_name = '' then raise exception '请填写货品名称' using errcode = '22023'; end if;
    if v_spec = '' then raise exception '请填写货品规格' using errcode = '22023'; end if;
    if v_unit = '' then raise exception '请填写货品最小单位' using errcode = '22023'; end if;
    if not exists (select 1 from public.product_categories where code = v_cat) then
      raise exception '请选择有效的货品分类' using errcode = '22023';
    end if;

    insert into public.product_creation_requests (
      store_id,
      source_type,
      task_id,
      task_item_id,
      requested_by,
      name,
      spec,
      count_unit,
      category_code
    ) values (
      v_task.store_id,
      'order',
      v_task.id,
      v_item.id,
      auth.uid(),
      v_name,
      v_spec,
      v_unit,
      v_cat
    )
    on conflict (task_id, task_item_id) where task_id is not null and task_item_id is not null
    do update set
      name = excluded.name,
      spec = excluded.spec,
      count_unit = excluded.count_unit,
      category_code = excluded.category_code,
      updated_at = now()
    returning * into v_request;

    insert into public.notifications (
      recipient_role, store_id, type, title, body, entity_type, entity_id, dedupe_key
    ) values (
      'admin',
      v_task.store_id,
      'product_creation_requested',
      '订货目录外货品待新增审核',
      v_request.name,
      'product_creation_request',
      v_request.id,
      'product-create-request:' || v_request.id || ':admin'
    ) on conflict (dedupe_key) do nothing;

    insert into public.notifications (
      recipient_role, store_id, type, title, body, entity_type, entity_id, dedupe_key
    ) values (
      'manager',
      v_task.store_id,
      'product_creation_requested',
      '订货目录外货品待新增审核',
      v_request.name,
      'product_creation_request',
      v_request.id,
      'product-create-request:' || v_request.id || ':manager'
    ) on conflict (dedupe_key) do nothing;

    return next v_request;
  end loop;
end;
$$;

revoke all on function public.request_order_product_creation(uuid, jsonb) from public, anon;
grant execute on function public.request_order_product_creation(uuid, jsonb) to authenticated;

-- Upgrade review_product_creation_request_v2 to also link order task items & in-transit items
create or replace function public.review_product_creation_request_v2(
  p_request_id uuid,
  p_action text,
  p_name text default null,
  p_spec text default null,
  p_count_unit text default null,
  p_category_code text default null,
  p_note text default null
)
returns public.product_creation_requests
language plpgsql
security definer
set search_path = public
as $$
declare
  v_request public.product_creation_requests%rowtype;
  v_product public.products%rowtype;
  v_name text;
  v_spec text;
  v_count_unit text;
  v_category_code text;
  v_original jsonb;
begin
  select * into v_request
  from public.product_creation_requests
  where id = p_request_id
  for update;

  if v_request.id is null or not public.can_manage_store(v_request.store_id) then
    raise exception '没有权限审核此货品申请' using errcode = '42501';
  end if;
  if v_request.status <> 'pending' then
    raise exception '此货品申请已处理' using errcode = '55000';
  end if;

  v_original := jsonb_build_object(
    'name', v_request.name,
    'spec', v_request.spec,
    'count_unit', v_request.count_unit,
    'category_code', v_request.category_code
  );

  if p_action = 'approve' then
    v_name := btrim(coalesce(p_name, v_request.name));
    v_spec := btrim(coalesce(p_spec, v_request.spec));
    v_count_unit := btrim(coalesce(p_count_unit, v_request.count_unit));
    v_category_code := btrim(coalesce(p_category_code, v_request.category_code));

    if v_name = '' or v_spec = '' or v_count_unit = '' then
      raise exception '货品名称、规格和单位均为必填项' using errcode = '23514';
    end if;
    if not exists(select 1 from public.product_categories where code = v_category_code) then
      raise exception '请选择有效的货品分类' using errcode = '23514';
    end if;

    select * into v_product
    from public.products
    where store_id = v_request.store_id
      and public.normalize_product_name(name) = public.normalize_product_name(v_name)
    limit 1
    for update;

    if v_product.id is not null then
      raise exception '货品列表中已有货品“%”，不可重复新增。', v_product.name
        using errcode = '23505', constraint = 'products_store_normalized_name_uidx';
    end if;

    insert into public.products(store_id, name, spec, count_unit, category_code, sort_order, is_active)
    values(
      v_request.store_id,
      v_name,
      v_spec,
      v_count_unit,
      v_category_code,
      (select coalesce(max(sort_order), 0) + 10 from public.products where store_id = v_request.store_id),
      true
    )
    returning * into v_product;

    if v_request.arrival_item_id is not null then
      update public.arrival_report_items
      set product_id = v_product.id,
          is_unmatched_product = false,
          product_name_snapshot = v_product.name,
          unit = v_product.count_unit
      where id = v_request.arrival_item_id;
    end if;

    if v_request.task_item_id is not null then
      update public.task_items
      set product_id = v_product.id,
          is_extra_item = false,
          product_snapshot = jsonb_build_object(
            'product_id', v_product.id,
            'name', v_product.name,
            'spec', v_product.spec,
            'count_unit', v_product.count_unit,
            'category_code', v_product.category_code,
            'product_code', v_product.product_code
          )
      where id = v_request.task_item_id;

      update public.procurement_in_transit_items
      set product_id = v_product.id,
          product_name_snapshot = v_product.name,
          spec_snapshot = v_product.spec,
          unit_snapshot = v_product.count_unit
      where order_task_item_id = v_request.task_item_id
        and product_id is null;
    end if;

    update public.product_creation_requests
    set name = v_name,
        spec = v_spec,
        count_unit = v_count_unit,
        category_code = v_category_code,
        status = 'approved',
        product_id = v_product.id,
        reviewed_by = auth.uid(),
        reviewed_at = now(),
        review_note = nullif(btrim(p_note), '')
    where id = v_request.id
    returning * into v_request;
  elsif p_action = 'reject' then
    update public.product_creation_requests
    set status = 'rejected',
        reviewed_by = auth.uid(),
        reviewed_at = now(),
        review_note = nullif(btrim(p_note), '')
    where id = v_request.id
    returning * into v_request;
  else
    raise exception '无效的审核操作' using errcode = '22023';
  end if;

  delete from public.notifications
  where entity_type = 'product_creation_request' and entity_id = v_request.id;

  insert into public.audit_logs(store_id, actor_id, action, entity_table, entity_id, metadata)
  values(
    v_request.store_id,
    auth.uid(),
    case when p_action = 'approve' then 'product_creation_request_approved' else 'product_creation_request_rejected' end,
    'product_creation_requests',
    v_request.id,
    jsonb_build_object(
      'source_type', v_request.source_type,
      'original', v_original,
      'final', jsonb_build_object('name', v_request.name, 'spec', v_request.spec, 'count_unit', v_request.count_unit, 'category_code', v_request.category_code),
      'product_id', v_request.product_id,
      'note', v_request.review_note
    )
  );

  return v_request;
end;
$$;

-- Notify admin when staff submits an order task
create or replace function private.notify_admin_on_order_submit()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_store_name text;
  v_item_count integer;
begin
  if new.task_type = 'order'
    and new.status = 'submitted'
    and (tg_op = 'INSERT' or old.status is distinct from 'submitted') then
    select name into v_store_name from public.stores where id = new.store_id;
    select count(*) into v_item_count
    from public.task_items
    where task_id = new.id and status = 'completed';

    insert into public.notifications (
      recipient_role,
      store_id,
      type,
      title,
      body,
      entity_type,
      entity_id,
      dedupe_key
    ) values (
      'admin',
      new.store_id,
      'order_submitted',
      '订货申请待确认采购',
      coalesce(v_store_name, '门店') || ' 提交了 ' || coalesce(v_item_count, 0) || ' 项订货申请',
      'order_task',
      new.id,
      'order-submitted:' || new.id || ':admin'
    ) on conflict (dedupe_key) do nothing;
  end if;
  return new;
end;
$$;

drop trigger if exists tasks_order_submitted_notify on public.tasks;
create trigger tasks_order_submitted_notify
  after insert or update of status on public.tasks
  for each row execute function private.notify_admin_on_order_submit();

-- ============================================================================
-- 7. Procurement Confirmation, In-Transit Registration, Overdue Refresh & Resolution
-- ============================================================================
create or replace function public.admin_confirm_order_task(
  p_task_id uuid,
  p_confirmed_item_ids uuid[],
  p_platform text default 'general',
  p_expected_days integer default null,
  p_note text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_task public.tasks%rowtype;
  v_settings public.procurement_tracking_settings%rowtype;
  v_platform text;
  v_days integer;
  v_ordered_at timestamptz := now();
  v_deadline timestamptz;
  v_confirmed_ids uuid[] := coalesce(p_confirmed_item_ids, '{}'::uuid[]);
  v_item public.task_items%rowtype;
  v_confirmed_count integer := 0;
  v_unconfirmed_count integer := 0;
  v_batch_key text;
begin
  if public.current_user_role() <> 'admin' then
    raise exception 'administrator role required' using errcode = '42501';
  end if;

  select * into v_task
  from public.tasks
  where id = p_task_id and task_type = 'order' and status = 'submitted'
  for update;

  if v_task.id is null or not public.has_store_access(v_task.store_id) then
    raise exception '未找到可确认的订货申请单' using errcode = 'P0002';
  end if;

  v_platform := case when p_platform in ('general', 'mendian_guanjia', 'taobao_ecommerce', 'other') then p_platform else 'general' end;
  select * into v_settings from public.procurement_tracking_settings where singleton;

  if p_expected_days is not null and p_expected_days between 1 and 30 then
    v_days := p_expected_days;
  elsif v_platform = 'mendian_guanjia' then
    v_days := coalesce(v_settings.mendian_guanjia_in_transit_days, 6);
  else
    v_days := coalesce(v_settings.default_in_transit_days, 4);
  end if;

  v_deadline := v_ordered_at + make_interval(days => v_days);
  v_batch_key := 'order:' || v_task.id::text;

  for v_item in
    select * from public.task_items
    where task_id = v_task.id and status = 'completed'
    order by sort_order asc
  loop
    if v_item.id = any(v_confirmed_ids) then
      v_confirmed_count := v_confirmed_count + 1;
      update public.task_items
      set order_confirmed = true
      where id = v_item.id;

      insert into public.procurement_in_transit_items (
        store_id,
        batch_key,
        source_type,
        source_platform,
        order_task_id,
        order_task_item_id,
        product_id,
        product_code_snapshot,
        product_name_snapshot,
        spec_snapshot,
        unit_snapshot,
        ordered_quantity,
        ordered_at,
        ordered_by,
        expected_days,
        deadline_at,
        status
      ) values (
        v_task.store_id,
        v_batch_key,
        'order_task',
        v_platform,
        v_task.id,
        v_item.id,
        v_item.product_id,
        nullif(btrim(coalesce(v_item.product_snapshot ->> 'product_code', '')), ''),
        coalesce(nullif(btrim(v_item.product_snapshot ->> 'name'), ''), '未知货品'),
        coalesce(v_item.product_snapshot ->> 'spec', ''),
        coalesce(v_item.product_snapshot ->> 'count_unit', ''),
        v_item.quantity,
        v_ordered_at,
        auth.uid(),
        v_days,
        v_deadline,
        'in_transit'
      )
      on conflict (order_task_item_id) where order_task_item_id is not null
      do update set
        source_platform = excluded.source_platform,
        expected_days = excluded.expected_days,
        deadline_at = case
          when public.procurement_in_transit_items.status in ('received', 'resolved_late_arrival')
            then public.procurement_in_transit_items.deadline_at
          else excluded.deadline_at
        end,
        status = case
          when public.procurement_in_transit_items.status = 'cancelled' then 'in_transit'
          else public.procurement_in_transit_items.status
        end,
        updated_at = now();
    else
      v_unconfirmed_count := v_unconfirmed_count + 1;
      update public.task_items
      set order_confirmed = false
      where id = v_item.id;

      update public.procurement_in_transit_items
      set status = 'cancelled',
          resolution_type = 'not_arrived_cancelled',
          resolution_note = '管理员取消订货勾选',
          resolved_by = auth.uid(),
          resolved_at = now()
      where order_task_item_id = v_item.id
        and status in ('in_transit', 'overdue_pending');
    end if;
  end loop;

  update public.tasks
  set order_review_status = 'confirmed',
      order_reviewed_at = v_ordered_at,
      order_reviewed_by = auth.uid(),
      order_review_note = nullif(btrim(coalesce(p_note, '')), ''),
      order_default_platform = v_platform
  where id = v_task.id;

  delete from public.notifications
  where entity_type = 'order_task' and entity_id = v_task.id;

  insert into public.audit_logs (store_id, actor_id, action, entity_table, entity_id, metadata)
  values (
    v_task.store_id,
    auth.uid(),
    'order_task_confirmed',
    'tasks',
    v_task.id,
    jsonb_build_object(
      'confirmed_count', v_confirmed_count,
      'unconfirmed_count', v_unconfirmed_count,
      'platform', v_platform,
      'expected_days', v_days
    )
  );

  return jsonb_build_object(
    'task_id', v_task.id,
    'confirmed_count', v_confirmed_count,
    'unconfirmed_count', v_unconfirmed_count,
    'expected_days', v_days,
    'deadline_at', v_deadline,
    'platform', v_platform
  );
end;
$$;

create or replace function public.admin_register_in_transit_items(
  p_store_id uuid,
  p_source_type text,
  p_source_platform text,
  p_items jsonb,
  p_expected_days integer default null,
  p_ordered_at timestamptz default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_settings public.procurement_tracking_settings%rowtype;
  v_source_type text;
  v_platform text;
  v_days integer;
  v_ordered_at timestamptz := coalesce(p_ordered_at, now());
  v_deadline timestamptz;
  v_batch_key text;
  v_entry jsonb;
  v_name text;
  v_code text;
  v_spec text;
  v_unit text;
  v_qty numeric;
  v_product_id uuid;
  v_inserted integer := 0;
begin
  if public.current_user_role() <> 'admin' or not public.has_store_access(p_store_id) then
    raise exception 'administrator store access required' using errcode = '42501';
  end if;

  v_source_type := case when p_source_type in ('admin_screenshot', 'admin_manual') then p_source_type else 'admin_manual' end;
  v_platform := case when p_source_platform in ('general', 'mendian_guanjia', 'taobao_ecommerce', 'other') then p_source_platform else 'general' end;

  select * into v_settings from public.procurement_tracking_settings where singleton;
  if p_expected_days is not null and p_expected_days between 1 and 30 then
    v_days := p_expected_days;
  elsif v_platform = 'mendian_guanjia' then
    v_days := coalesce(v_settings.mendian_guanjia_in_transit_days, 6);
  else
    v_days := coalesce(v_settings.default_in_transit_days, 4);
  end if;

  v_deadline := v_ordered_at + make_interval(days => v_days);
  v_batch_key := v_source_type || ':' || gen_random_uuid()::text;

  for v_entry in
    select value from jsonb_array_elements(coalesce(p_items, '[]'::jsonb))
  loop
    v_name := btrim(coalesce(v_entry ->> 'product_name', v_entry ->> 'name', ''));
    if v_name = '' then
      continue;
    end if;
    v_code := nullif(btrim(coalesce(v_entry ->> 'product_code', '')), '');
    v_spec := btrim(coalesce(v_entry ->> 'spec', ''));
    v_unit := btrim(coalesce(v_entry ->> 'unit', v_entry ->> 'count_unit', ''));
    v_product_id := nullif(btrim(coalesce(v_entry ->> 'product_id', '')), '')::uuid;
    v_qty := case
      when nullif(btrim(coalesce(v_entry ->> 'quantity', '')), '') is null then null
      else greatest(0, (v_entry ->> 'quantity')::numeric)
    end;

    -- Auto-link to store product by product_id, product_code, or normalized name
    if v_product_id is not null then
      select id, name, spec, count_unit, product_code
      into v_product_id, v_name, v_spec, v_unit, v_code
      from public.products
      where id = v_product_id and store_id = p_store_id;
    elsif v_code is not null then
      select id, name, spec, count_unit
      into v_product_id, v_name, v_spec, v_unit
      from public.products
      where store_id = p_store_id and lower(btrim(coalesce(product_code, ''))) = lower(v_code)
      limit 1;
    end if;

    if v_product_id is null then
      select id, name, spec, count_unit, product_code
      into v_product_id, v_name, v_spec, v_unit, v_code
      from public.products
      where store_id = p_store_id
        and public.normalize_product_name(name) = public.normalize_product_name(v_name)
      limit 1;
    end if;

    v_name := coalesce(nullif(btrim(v_name), ''), btrim(coalesce(v_entry ->> 'product_name', v_entry ->> 'name', '未知货品')));

    insert into public.procurement_in_transit_items (
      store_id,
      batch_key,
      source_type,
      source_platform,
      product_id,
      product_code_snapshot,
      product_name_snapshot,
      spec_snapshot,
      unit_snapshot,
      ordered_quantity,
      ordered_at,
      ordered_by,
      expected_days,
      deadline_at,
      status
    ) values (
      p_store_id,
      v_batch_key,
      v_source_type,
      v_platform,
      v_product_id,
      v_code,
      v_name,
      coalesce(v_spec, ''),
      coalesce(v_unit, ''),
      v_qty,
      v_ordered_at,
      auth.uid(),
      v_days,
      v_deadline,
      'in_transit'
    );
    v_inserted := v_inserted + 1;
  end loop;

  if v_inserted = 0 then
    raise exception '请至少选择或填写一项有效的在途货品' using errcode = '22023';
  end if;

  insert into public.audit_logs (store_id, actor_id, action, entity_table, entity_id, metadata)
  values (
    p_store_id,
    auth.uid(),
    'in_transit_items_registered',
    'procurement_in_transit_items',
    null,
    jsonb_build_object(
      'batch_key', v_batch_key,
      'source_type', v_source_type,
      'source_platform', v_platform,
      'expected_days', v_days,
      'count', v_inserted
    )
  );

  return jsonb_build_object(
    'batch_key', v_batch_key,
    'inserted_count', v_inserted,
    'expected_days', v_days,
    'deadline_at', v_deadline,
    'source_platform', v_platform
  );
end;
$$;

-- Reconcile and refresh overdue in-transit items (safe to call on any page load or cron)
create or replace function public.refresh_store_in_transit_overdue(p_store_id uuid default null)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_reconciled integer := 0;
  v_overdue integer := 0;
  v_item record;
  v_match record;
begin
  if auth.uid() is null and current_user <> 'service_role' then
    raise exception 'authentication required' using errcode = '42501';
  end if;
  if p_store_id is not null and current_user <> 'service_role' and not public.has_store_access(p_store_id) then
    raise exception 'store access required' using errcode = '42501';
  end if;

  -- Safety net: auto-reconcile any still-open in_transit items that already have a valid arrival after ordered_at
  for v_item in
    select it.*
    from public.procurement_in_transit_items it
    where it.status = 'in_transit'
      and (p_store_id is null or it.store_id = p_store_id)
      and (current_user = 'service_role' or public.has_store_access(it.store_id))
    order by it.ordered_at asc, it.created_at asc
  loop
    select r.id as report_id, ai.id as item_id, coalesce(r.submitted_at, now()) as submitted_at
    into v_match
    from public.arrival_reports r
    join public.arrival_report_items ai on ai.report_id = r.id
    where r.store_id = v_item.store_id
      and r.status in ('submitted', 'viewed')
      and coalesce((r.arrival_date + r.arrival_time) at time zone 'Asia/Shanghai', r.submitted_at) >= (v_item.ordered_at - interval '12 hours')
      and (
        (v_item.product_id is not null and ai.product_id = v_item.product_id)
        or public.normalize_product_name(ai.product_name_snapshot) = public.normalize_product_name(v_item.product_name_snapshot)
      )
      and not exists (
        select 1 from public.procurement_in_transit_items used
        where used.matched_arrival_item_id = ai.id
      )
    order by coalesce(r.submitted_at, r.created_at) asc
    limit 1;

    if v_match.item_id is not null then
      update public.procurement_in_transit_items
      set status = 'received',
          matched_arrival_report_id = v_match.report_id,
          matched_arrival_item_id = v_match.item_id,
          received_at = v_match.submitted_at
      where id = v_item.id;
      v_reconciled := v_reconciled + 1;
    end if;
  end loop;

  -- Flip expired in_transit items into overdue_pending
  update public.procurement_in_transit_items it
  set status = 'overdue_pending'
  where it.status = 'in_transit'
    and it.deadline_at < now()
    and (p_store_id is null or it.store_id = p_store_id)
    and (current_user = 'service_role' or public.has_store_access(it.store_id));
  get diagnostics v_overdue = row_count;

  return jsonb_build_object(
    'reconciled_count', v_reconciled,
    'newly_overdue_count', v_overdue
  );
end;
$$;

create or replace function public.list_store_in_transit_items(
  p_store_id uuid default null,
  p_include_resolved boolean default false
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_items jsonb;
begin
  if auth.uid() is null then
    raise exception 'authentication required' using errcode = '42501';
  end if;
  if p_store_id is not null and not public.has_store_access(p_store_id) then
    raise exception 'store access required' using errcode = '42501';
  end if;

  perform public.refresh_store_in_transit_overdue(p_store_id);

  select coalesce(jsonb_agg(jsonb_build_object(
    'id', it.id,
    'store_id', it.store_id,
    'store_name', coalesce(s.name, '门店'),
    'batch_key', it.batch_key,
    'source_type', it.source_type,
    'source_platform', it.source_platform,
    'order_task_id', it.order_task_id,
    'order_task_item_id', it.order_task_item_id,
    'product_id', it.product_id,
    'product_code_snapshot', it.product_code_snapshot,
    'product_name_snapshot', it.product_name_snapshot,
    'spec_snapshot', it.spec_snapshot,
    'unit_snapshot', it.unit_snapshot,
    'ordered_quantity', it.ordered_quantity,
    'ordered_at', it.ordered_at,
    'ordered_by', it.ordered_by,
    'ordered_by_name', coalesce(ob.display_name, ''),
    'expected_days', it.expected_days,
    'deadline_at', it.deadline_at,
    'delay_count', it.delay_count,
    'status', it.status,
    'matched_arrival_report_id', it.matched_arrival_report_id,
    'matched_arrival_report_no', ar.report_no,
    'received_at', it.received_at,
    'resolution_type', it.resolution_type,
    'resolution_note', it.resolution_note,
    'resolved_by_name', coalesce(rb.display_name, ''),
    'resolved_at', it.resolved_at,
    'escalated_to_admin', it.escalated_to_admin
  ) order by
    case it.status
      when 'overdue_pending' then 0
      when 'cancel_requested' then 1
      when 'in_transit' then 2
      when 'resolved_late_arrival' then 3
      when 'received' then 4
      else 5
    end asc,
    it.deadline_at asc,
    it.created_at desc), '[]'::jsonb)
  into v_items
  from public.procurement_in_transit_items it
  left join public.stores s on s.id = it.store_id
  left join public.profiles ob on ob.id = it.ordered_by
  left join public.profiles rb on rb.id = it.resolved_by
  left join public.arrival_reports ar on ar.id = it.matched_arrival_report_id
  where public.has_store_access(it.store_id)
    and (p_store_id is null or it.store_id = p_store_id)
    and (
      p_include_resolved
      or it.status in ('in_transit', 'overdue_pending', 'cancel_requested')
    )
    and (
      not p_include_resolved
      or it.updated_at >= now() - interval '60 days'
      or it.status in ('in_transit', 'overdue_pending', 'cancel_requested')
    );

  return jsonb_build_object(
    'items', v_items,
    'settings', public.get_procurement_tracking_settings()
  );
end;
$$;

create or replace function public.resolve_overdue_in_transit_item(
  p_item_id uuid,
  p_action text,
  p_note text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public, private
as $$
declare
  v_item public.procurement_in_transit_items%rowtype;
  v_settings public.procurement_tracking_settings%rowtype;
  v_note text := nullif(btrim(coalesce(p_note, '')), '');
  v_ext_days integer;
  v_max_ext integer;
  v_staff record;
  v_event_date date := (now() at time zone 'Asia/Shanghai')::date;
  v_store_name text;
begin
  if auth.uid() is null then
    raise exception 'authentication required' using errcode = '42501';
  end if;

  select * into v_item
  from public.procurement_in_transit_items
  where id = p_item_id
  for update;

  if v_item.id is null or not public.has_store_access(v_item.store_id) then
    raise exception '未找到该在途货品记录' using errcode = 'P0002';
  end if;

  if v_item.status not in ('overdue_pending', 'in_transit') then
    raise exception '该在途货品已处理，无需重复操作' using errcode = '55000';
  end if;

  select * into v_settings from public.procurement_tracking_settings where singleton;
  select name into v_store_name from public.stores where id = v_item.store_id;
  v_ext_days := coalesce(v_settings.delay_extension_days, 2);
  v_max_ext := coalesce(v_settings.max_delay_extensions, 1);

  if p_action = 'delay' then
    if v_note is null then
      raise exception '请填写未到货或物流延迟说明' using errcode = '22023';
    end if;
    if v_item.delay_count >= v_max_ext then
      update public.procurement_in_transit_items
      set escalated_to_admin = true,
          resolution_type = 'delayed',
          resolution_note = v_note,
          resolved_by = auth.uid(),
          resolved_at = now()
      where id = v_item.id
      returning * into v_item;

      insert into public.notifications (
        recipient_role, store_id, type, title, body, entity_type, entity_id, dedupe_key
      ) values (
        'admin',
        v_item.store_id,
        'in_transit_escalated',
        '在途货品多次超期需人工处理',
        coalesce(v_store_name, '门店') || ' · ' || v_item.product_name_snapshot || '：' || v_note,
        'in_transit_item',
        v_item.id,
        'in-transit-escalated:' || v_item.id::text
      ) on conflict (dedupe_key) do nothing;

      return jsonb_build_object('status', v_item.status, 'escalated', true, 'deadline_at', v_item.deadline_at);
    end if;

    update public.procurement_in_transit_items
    set status = 'in_transit',
        delay_count = v_item.delay_count + 1,
        deadline_at = greatest(now(), v_item.deadline_at) + make_interval(days => v_ext_days),
        resolution_type = 'delayed',
        resolution_note = v_note,
        resolved_by = auth.uid(),
        resolved_at = now()
    where id = v_item.id
    returning * into v_item;

    return jsonb_build_object('status', v_item.status, 'escalated', false, 'deadline_at', v_item.deadline_at);

  elsif p_action = 'request_cancel' then
    if v_note is null then
      raise exception '请填写缺货、退订或换货原因' using errcode = '22023';
    end if;

    update public.procurement_in_transit_items
    set status = 'cancel_requested',
        resolution_type = 'not_arrived_cancelled',
        resolution_note = v_note,
        resolved_by = auth.uid(),
        resolved_at = now()
    where id = v_item.id
    returning * into v_item;

    insert into public.notifications (
      recipient_role, store_id, type, title, body, entity_type, entity_id, dedupe_key
    ) values (
      'admin',
      v_item.store_id,
      'in_transit_cancel_requested',
      '在途货品未到/退订待确认关闭',
      coalesce(v_store_name, '门店') || ' · ' || v_item.product_name_snapshot || '：' || v_note,
      'in_transit_item',
      v_item.id,
      'in-transit-cancel:' || v_item.id::text
    ) on conflict (dedupe_key) do nothing;

    return jsonb_build_object('status', v_item.status);

  elsif p_action = 'confirm_missed_arrival' then
    update public.procurement_in_transit_items
    set status = 'resolved_late_arrival',
        resolution_type = 'late_arrival_confirmed',
        resolution_note = coalesce(v_note, '员工确认已到货但此前漏登记'),
        resolved_by = auth.uid(),
        resolved_at = now()
    where id = v_item.id
    returning * into v_item;

    -- Silent all-store-staff accountability deduction for confirmed unlogged missed arrival
    for v_staff in select * from private.store_active_staff_profiles(v_item.store_id)
    loop
      perform private.apply_inventory_performance_deduction(
        v_item.store_id,
        'in_transit_late_arrival',
        'in-transit-missed:' || v_item.batch_key || ':' || v_staff.profile_id::text,
        v_item.order_task_id,
        v_item.batch_key,
        auth.uid(),
        v_staff.profile_id,
        'all_store_staff',
        1,
        jsonb_build_array(jsonb_build_object(
          'productName', v_item.product_name_snapshot,
          'reasonCode', 'missed_arrival_unlogged',
          'reasonLabel', '在途超期确认漏登到货（未补录）',
          'severity', 'critical',
          'detail', coalesce(v_note, '超过最晚到货期未登记')
        )),
        '库存数据核查（门店全员连带）：在途货品「' || v_item.product_name_snapshot || '」超期确认漏记到货',
        1.50,
        v_event_date
      );
    end loop;

    return jsonb_build_object('status', v_item.status);
  else
    raise exception '不支持的处置类型' using errcode = '22023';
  end if;
end;
$$;

create or replace function public.admin_review_in_transit_item(
  p_item_id uuid,
  p_action text,
  p_note text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_item public.procurement_in_transit_items%rowtype;
  v_note text := nullif(btrim(coalesce(p_note, '')), '');
begin
  if public.current_user_role() <> 'admin' then
    raise exception 'administrator role required' using errcode = '42501';
  end if;

  select * into v_item
  from public.procurement_in_transit_items
  where id = p_item_id
  for update;

  if v_item.id is null or not public.has_store_access(v_item.store_id) then
    raise exception '未找到该在途货品记录' using errcode = 'P0002';
  end if;

  if p_action in ('approve_cancel', 'force_close') then
    update public.procurement_in_transit_items
    set status = 'cancelled',
        resolution_type = 'not_arrived_cancelled',
        resolution_note = coalesce(v_note, v_item.resolution_note, '管理员已确认关闭'),
        resolved_by = auth.uid(),
        resolved_at = now(),
        escalated_to_admin = false
    where id = v_item.id
    returning * into v_item;
  elsif p_action = 'reject_cancel' then
    update public.procurement_in_transit_items
    set status = case when v_item.deadline_at < now() then 'overdue_pending' else 'in_transit' end,
        resolution_note = coalesce(v_note, '管理员退回关闭申请，请核查到货'),
        escalated_to_admin = false
    where id = v_item.id
    returning * into v_item;
  elsif p_action = 'mark_received' then
    update public.procurement_in_transit_items
    set status = 'received',
        received_at = now(),
        resolution_note = coalesce(v_note, '管理员手动核销已到货'),
        resolved_by = auth.uid(),
        resolved_at = now(),
        escalated_to_admin = false
    where id = v_item.id
    returning * into v_item;
  else
    raise exception '无效的管理员审批操作' using errcode = '22023';
  end if;

  delete from public.notifications
  where entity_type = 'in_transit_item' and entity_id = v_item.id;

  return jsonb_build_object('id', v_item.id, 'status', v_item.status);
end;
$$;

revoke all on function public.admin_confirm_order_task(uuid, uuid[], text, integer, text),
  public.admin_register_in_transit_items(uuid, text, text, jsonb, integer, timestamptz),
  public.refresh_store_in_transit_overdue(uuid),
  public.list_store_in_transit_items(uuid, boolean),
  public.resolve_overdue_in_transit_item(uuid, text, text),
  public.admin_review_in_transit_item(uuid, text, text)
from public, anon;

grant execute on function public.admin_confirm_order_task(uuid, uuid[], text, integer, text),
  public.admin_register_in_transit_items(uuid, text, text, jsonb, integer, timestamptz),
  public.refresh_store_in_transit_overdue(uuid),
  public.list_store_in_transit_items(uuid, boolean),
  public.resolve_overdue_in_transit_item(uuid, text, text),
  public.admin_review_in_transit_item(uuid, text, text)
to authenticated;

-- ============================================================================
-- 8. Auto-Reconcile In-Transit Items on Normal Arrival Submission (FIFO)
-- ============================================================================
create or replace function public.submit_arrival_report_with_product_requests(
  p_report_id uuid,
  p_expected_version integer,
  p_idempotency_key text,
  p_requests jsonb default '[]'::jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = public, private
as $$
declare
  v_report jsonb;
  v_report_row public.arrival_reports%rowtype;
  v_missing integer;
  v_unit_mismatch integer;
  v_arrival_item public.arrival_report_items%rowtype;
  v_transit public.procurement_in_transit_items%rowtype;
  v_late_batch record;
  v_staff record;
  v_late_points numeric(5, 2);
  v_event_date date := (now() at time zone 'Asia/Shanghai')::date;
  v_late_batches text[] := '{}'::text[];
begin
  select count(*) into v_missing
  from public.arrival_report_items item
  where item.report_id = p_report_id
    and item.is_unmatched_product
    and not exists (
      select 1
      from jsonb_array_elements(coalesce(p_requests, '[]'::jsonb)) entry
      where (entry ->> 'arrival_item_id')::uuid = item.id
    );

  if v_missing > 0 then
    raise exception '存在未匹配货品尚未申请新增，请先填写并申请新增后再提交'
      using errcode = '23514';
  end if;

  select count(*) into v_unit_mismatch
  from public.arrival_report_items item
  join public.products product on product.id = item.product_id
  where item.report_id = p_report_id
    and not item.is_unmatched_product
    and item.product_id is not null
    and nullif(btrim(item.unit), '') is distinct from product.count_unit;

  if v_unit_mismatch > 0 then
    raise exception '已匹配货品必须使用货品库中的计量单位'
      using errcode = '23514';
  end if;

  v_report := public.submit_arrival_report(
    p_report_id,
    p_expected_version,
    p_idempotency_key
  );

  update public.products product
  set is_active = true
  from public.arrival_report_items item
  where item.report_id = p_report_id
    and item.product_id = product.id
    and product.is_active = false;

  if jsonb_array_length(coalesce(p_requests, '[]'::jsonb)) > 0 then
    perform * from public.request_arrival_product_creation(p_report_id, p_requests);
  end if;

  -- Seamless FIFO auto-reconciliation against active/overdue in-transit items
  select * into v_report_row from public.arrival_reports where id = p_report_id;

  if v_report_row.id is not null then
    for v_arrival_item in
      select * from public.arrival_report_items
      where report_id = p_report_id
      order by sort_order asc
    loop
      select * into v_transit
      from public.procurement_in_transit_items it
      where it.store_id = v_report_row.store_id
        and it.status in ('in_transit', 'overdue_pending')
        and (
          (v_arrival_item.product_id is not null and it.product_id = v_arrival_item.product_id)
          or public.normalize_product_name(it.product_name_snapshot) = public.normalize_product_name(v_arrival_item.product_name_snapshot)
        )
      order by
        case when it.status = 'overdue_pending' then 0 else 1 end asc,
        it.ordered_at asc,
        it.created_at asc
      limit 1
      for update;

      if v_transit.id is not null then
        if v_transit.status = 'overdue_pending' or v_transit.deadline_at < now() then
          update public.procurement_in_transit_items
          set status = 'resolved_late_arrival',
              resolution_type = 'late_arrival_logged',
              resolution_note = coalesce(resolution_note, '员工已补录到货单 ' || v_report_row.report_no),
              matched_arrival_report_id = v_report_row.id,
              matched_arrival_item_id = v_arrival_item.id,
              received_at = now(),
              resolved_by = auth.uid(),
              resolved_at = now(),
              escalated_to_admin = false
          where id = v_transit.id;

          if not (v_transit.batch_key = any(v_late_batches)) then
            v_late_batches := array_append(v_late_batches, v_transit.batch_key);
          end if;
        else
          update public.procurement_in_transit_items
          set status = 'received',
              matched_arrival_report_id = v_report_row.id,
              matched_arrival_item_id = v_arrival_item.id,
              received_at = now(),
              escalated_to_admin = false
          where id = v_transit.id;
        end if;
      end if;
    end loop;

    -- Silent all-store-staff deduction for overdue late-logged arrival batches (tiered 1.0 / 1.5 / 2.0)
    for v_late_batch in
      select
        it.batch_key,
        max(it.order_task_id::text)::uuid as order_task_id,
        count(*)::integer as item_count,
        jsonb_agg(jsonb_build_object(
          'productName', it.product_name_snapshot,
          'reasonCode', 'late_arrival_logged',
          'reasonLabel', '在途超期补录到货',
          'severity', 'warning',
          'detail', '补录单号 ' || v_report_row.report_no
        )) as items_json,
        string_agg(it.product_name_snapshot, '、' order by it.product_name_snapshot) as names_text
      from public.procurement_in_transit_items it
      where it.store_id = v_report_row.store_id
        and it.batch_key = any(v_late_batches)
        and it.status = 'resolved_late_arrival'
        and it.matched_arrival_report_id = v_report_row.id
      group by it.batch_key
    loop
      v_late_points := case
        when v_late_batch.item_count >= 6 then 2.00
        when v_late_batch.item_count >= 3 then 1.50
        else 1.00
      end;

      for v_staff in select * from private.store_active_staff_profiles(v_report_row.store_id)
      loop
        perform private.apply_inventory_performance_deduction(
          v_report_row.store_id,
          'in_transit_late_arrival',
          'in-transit-late-log:' || v_late_batch.batch_key || ':' || v_report_row.id::text || ':' || v_staff.profile_id::text,
          v_late_batch.order_task_id,
          v_late_batch.batch_key,
          auth.uid(),
          v_staff.profile_id,
          'all_store_staff',
          v_late_batch.item_count,
          v_late_batch.items_json,
          '库存数据核查（门店全员连带）：在途超期补登到货（' || v_late_batch.item_count || '项：' || left(v_late_batch.names_text, 60) || '）',
          v_late_points,
          v_event_date
        );
      end loop;
    end loop;
  end if;

  return v_report;
end;
$$;

-- ============================================================================
-- 9. Atomic Inventory Submission with Anomaly Resolutions, Zero-Archive & Silent Accountability
-- ============================================================================
create or replace function public.submit_inventory_task_with_resolutions(
  p_task_id uuid,
  p_resolutions jsonb default '[]'::jsonb,
  p_archive_item_ids uuid[] default '{}'::uuid[],
  p_export_meta jsonb default '{}'::jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = public, private
as $$
declare
  v_task public.tasks%rowtype;
  v_submitted_at timestamptz := now();
  v_entry jsonb;
  v_item_id uuid;
  v_reason_code text;
  v_reason_note text;
  v_severity text;
  v_codes text[];
  v_exclude boolean;
  v_archive_id uuid;
  v_archived_count integer := 0;
  v_count_err_items jsonb := '[]'::jsonb;
  v_count_err_count integer := 0;
  v_count_err_names text := '';
  v_missed_arr_items jsonb := '[]'::jsonb;
  v_missed_arr_count integer := 0;
  v_missed_arr_names text := '';
  v_item_row public.task_items%rowtype;
  v_product_name text;
  v_reason_label text;
  v_points numeric(5, 2);
  v_event_date date := (now() at time zone 'Asia/Shanghai')::date;
  v_staff record;
  v_next_export_meta jsonb;
begin
  if auth.uid() is null then
    raise exception 'authentication required' using errcode = '42501';
  end if;

  select * into v_task
  from public.tasks
  where id = p_task_id
    and task_type = 'inventory'
    and created_by = auth.uid()
  for update;

  if v_task.id is null then
    raise exception '未找到可提交的盘点草稿' using errcode = 'P0002';
  end if;

  if v_task.status = 'submitted' then
    return jsonb_build_object(
      'task_id', v_task.id,
      'status', 'submitted',
      'submitted_at', v_task.submitted_at,
      'archived_count', 0
    );
  end if;

  -- Persist anomaly resolutions & dirty-data baseline flags
  for v_entry in
    select value from jsonb_array_elements(coalesce(p_resolutions, '[]'::jsonb))
  loop
    v_item_id := nullif(btrim(coalesce(v_entry ->> 'item_id', '')), '')::uuid;
    if v_item_id is null then continue; end if;

    select * into v_item_row
    from public.task_items
    where id = v_item_id and task_id = v_task.id;
    if v_item_row.id is null then continue; end if;

    v_reason_code := nullif(btrim(coalesce(v_entry ->> 'reason_code', '')), '');
    v_reason_note := nullif(btrim(coalesce(v_entry ->> 'reason_note', '')), '');
    v_severity := case
      when (v_entry ->> 'severity') in ('normal', 'warning', 'critical') then v_entry ->> 'severity'
      else null
    end;
    v_codes := case
      when jsonb_typeof(v_entry -> 'anomaly_codes') = 'array' then
        coalesce((select array_agg(elem) from jsonb_array_elements_text(v_entry -> 'anomaly_codes') as elem), '{}'::text[])
      else '{}'::text[]
    end;

    v_exclude := v_reason_code in ('missed_arrival', 'prev_count_error', 'missed_prev_count');

    update public.task_items
    set anomaly_severity = v_severity,
        anomaly_codes = v_codes,
        anomaly_reason_code = v_reason_code,
        anomaly_reason_note = v_reason_note,
        anomaly_resolved_at = case when v_reason_code is not null then v_submitted_at else null end,
        exclude_from_baseline = v_exclude
    where id = v_item_row.id;

    v_product_name := coalesce(nullif(btrim(v_item_row.product_snapshot ->> 'name'), ''), '未知货品');
    v_reason_label := case v_reason_code
      when 'missed_arrival' then '期间到货漏登记'
      when 'prev_count_error' then '上次点货数量填错'
      when 'missed_prev_count' then '之前漏点或未按时盘点'
      when 'actual_spoilage' then '实际报损/过期/撒漏/赠送'
      when 'store_transfer' then '门店调拨/借入借出'
      when 'sales_or_recipe_change' then '销量波动/配方调整'
      when 'other_verified' then '已现场复盘确认无误'
      else coalesce(v_reason_code, '')
    end;

    -- Bucket 1: Counter accountability (谁点货谁担责)
    if v_reason_code in ('prev_count_error', 'missed_prev_count') then
      v_count_err_count := v_count_err_count + 1;
      v_count_err_names := case when v_count_err_names = '' then v_product_name else v_count_err_names || '、' || v_product_name end;
      v_count_err_items := v_count_err_items || jsonb_build_array(jsonb_build_object(
        'productName', v_product_name,
        'reasonCode', v_reason_code,
        'reasonLabel', v_reason_label,
        'severity', coalesce(v_severity, 'critical'),
        'detail', coalesce(v_reason_note, '')
      ));
    -- Bucket 2: Missed arrival accountability (门店全体员工连带扣绩效)
    elsif v_reason_code = 'missed_arrival' then
      v_missed_arr_count := v_missed_arr_count + 1;
      v_missed_arr_names := case when v_missed_arr_names = '' then v_product_name else v_missed_arr_names || '、' || v_product_name end;
      v_missed_arr_items := v_missed_arr_items || jsonb_build_array(jsonb_build_object(
        'productName', v_product_name,
        'reasonCode', v_reason_code,
        'reasonLabel', v_reason_label,
        'severity', coalesce(v_severity, 'critical'),
        'detail', coalesce(v_reason_note, '')
      ));
    end if;
  end loop;

  -- Process optional zero-inventory archive requests gracefully
  if coalesce(array_length(p_archive_item_ids, 1), 0) > 0 then
    foreach v_archive_id in array p_archive_item_ids
    loop
      begin
        select * into v_item_row
        from public.task_items
        where id = v_archive_id
          and task_id = v_task.id
          and product_id is not null
          and product_action_status is null;
        if v_item_row.id is not null then
          perform public.manager_request_product_archive(v_item_row.id, '盘点数量为0，提交时顺手申请归档');
          v_archived_count := v_archived_count + 1;
        end if;
      exception when others then
        -- Do not block inventory submission if account lacks archive permission or item already pending
        null;
      end;
    end loop;
  end if;

  v_next_export_meta := coalesce(v_task.export_meta, '{}'::jsonb)
    || coalesce(p_export_meta, '{}'::jsonb)
    || jsonb_build_object('last_exported_at', v_submitted_at);

  update public.tasks
  set status = 'submitted',
      submitted_at = v_submitted_at,
      export_meta = v_next_export_meta
  where id = v_task.id;

  -- Silent automatic performance deduction (Plan B):
  -- Rule 1: Counter accountability (谁点货谁担责) -> 1 item: 1.5, 2-3 items: 2.5, 4+ items: 4.0 (cap 4.0/task)
  if v_count_err_count > 0 then
    v_points := case
      when v_count_err_count >= 4 then 4.00
      when v_count_err_count >= 2 then 2.50
      else 1.50
    end;
    perform private.apply_inventory_performance_deduction(
      v_task.store_id,
      'inventory_count_error',
      'inv-count-err:' || v_task.id::text || ':' || v_task.created_by::text,
      v_task.id,
      null,
      auth.uid(),
      v_task.created_by,
      'counter',
      v_count_err_count,
      v_count_err_items,
      '盘点数据失误（谁点货谁担责）：' || v_count_err_count || '项异常（' || left(v_count_err_names, 60) || '）',
      v_points,
      v_event_date
    );
  end if;

  -- Rule 2: Missed arrival accountability (门店全员连带) -> 1-2 items: 1.5, 3-5 items: 2.0, 6+ items: 3.0 (cap 3.0/task)
  if v_missed_arr_count > 0 then
    v_points := case
      when v_missed_arr_count >= 6 then 3.00
      when v_missed_arr_count >= 3 then 2.00
      else 1.50
    end;
    for v_staff in select * from private.store_active_staff_profiles(v_task.store_id)
    loop
      perform private.apply_inventory_performance_deduction(
        v_task.store_id,
        'inventory_missed_arrival',
        'inv-missed-arr:' || v_task.id::text || ':' || v_staff.profile_id::text,
        v_task.id,
        null,
        auth.uid(),
        v_staff.profile_id,
        'all_store_staff',
        v_missed_arr_count,
        v_missed_arr_items,
        '库存数据核查（门店全员连带）：盘点发现漏记到货（' || v_missed_arr_count || '项：' || left(v_missed_arr_names, 60) || '）',
        v_points,
        v_event_date
      );
    end loop;
  end if;

  -- Return clean neutral payload to staff (NEVER include deduction points or penalty info)
  return jsonb_build_object(
    'task_id', v_task.id,
    'status', 'submitted',
    'submitted_at', v_submitted_at,
    'archived_count', v_archived_count
  );
end;
$$;

revoke all on function public.submit_inventory_task_with_resolutions(uuid, jsonb, uuid[], jsonb) from public, anon;
grant execute on function public.submit_inventory_task_with_resolutions(uuid, jsonb, uuid[], jsonb) to authenticated;

-- ============================================================================
-- 10. Admin Accountability Query & Management RPCs
-- ============================================================================
create or replace function public.admin_list_inventory_accountability(
  p_store_id uuid default null,
  p_task_id uuid default null,
  p_month text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
stable
as $$
declare
  v_month_start date;
  v_month_end date;
  v_records jsonb;
begin
  if public.current_user_role() <> 'admin' then
    raise exception 'administrator role required' using errcode = '42501';
  end if;

  if p_month is not null and p_month ~ '^\d{4}-\d{2}$' then
    v_month_start := (p_month || '-01')::date;
    v_month_end := (v_month_start + interval '1 month - 1 day')::date;
  end if;

  select coalesce(jsonb_agg(jsonb_build_object(
    'id', r.id,
    'store_id', r.store_id,
    'store_name', coalesce(s.name, '门店'),
    'source_type', r.source_type,
    'task_id', r.task_id,
    'in_transit_batch_key', r.in_transit_batch_key,
    'trigger_actor_id', r.trigger_actor_id,
    'trigger_actor_name', coalesce(ta.display_name, ''),
    'target_profile_id', r.target_profile_id,
    'target_profile_name', coalesce(tp.display_name, ''),
    'responsibility_scope', r.responsibility_scope,
    'affected_item_count', r.affected_item_count,
    'affected_items', r.affected_items,
    'reason_summary', r.reason_summary,
    'computed_points', r.computed_points,
    'applied_points', r.applied_points,
    'penalty_id', r.penalty_id,
    'penalty_status', pp.status,
    'status', r.status,
    'admin_note', r.admin_note,
    'event_date', r.event_date,
    'created_at', r.created_at
  ) order by r.created_at desc), '[]'::jsonb)
  into v_records
  from public.inventory_accountability_records r
  left join public.stores s on s.id = r.store_id
  left join public.profiles ta on ta.id = r.trigger_actor_id
  left join public.profiles tp on tp.id = r.target_profile_id
  left join public.payroll_penalties pp on pp.id = r.penalty_id
  where public.has_store_access(r.store_id)
    and (p_store_id is null or r.store_id = p_store_id)
    and (p_task_id is null or r.task_id = p_task_id)
    and (v_month_start is null or r.event_date between v_month_start and v_month_end);

  return jsonb_build_object(
    'records', v_records,
    'settings', public.get_procurement_tracking_settings()
  );
end;
$$;

create or replace function public.admin_manage_inventory_accountability(
  p_record_id uuid,
  p_action text,
  p_points numeric default null,
  p_note text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_rec public.inventory_accountability_records%rowtype;
  v_note text := nullif(btrim(coalesce(p_note, '')), '');
  v_new_points numeric(5, 2);
begin
  if public.current_user_role() <> 'admin' then
    raise exception 'administrator role required' using errcode = '42501';
  end if;

  select * into v_rec
  from public.inventory_accountability_records
  where id = p_record_id
  for update;

  if v_rec.id is null or not public.has_store_access(v_rec.store_id) then
    raise exception '未找到绩效登记记录' using errcode = 'P0002';
  end if;

  if p_action = 'waive' then
    if v_rec.penalty_id is not null then
      update public.payroll_penalties
      set status = 'revoked',
          revoke_reason = coalesce(v_note, '管理员免扣库存绩效记录')
      where id = v_rec.penalty_id;
    end if;

    update public.inventory_accountability_records
    set status = 'waived',
        applied_points = 0,
        admin_note = coalesce(v_note, '管理员免扣'),
        reviewed_by = auth.uid(),
        reviewed_at = now()
    where id = v_rec.id
    returning * into v_rec;

  elsif p_action = 'adjust_points' then
    if p_points is null or p_points < 0 or p_points > 15 then
      raise exception '扣分值须在 0 至 15 分之间' using errcode = '22023';
    end if;
    v_new_points := round(p_points, 2);

    if v_rec.penalty_id is not null then
      update public.payroll_penalties
      set performance_deduction = v_new_points,
          status = case when v_new_points > 0 then 'active' else 'revoked' end,
          revoke_reason = case when v_new_points = 0 then coalesce(v_note, '管理员调整为 0 分') else null end
      where id = v_rec.penalty_id;
    end if;

    update public.inventory_accountability_records
    set applied_points = v_new_points,
        status = case when v_new_points > 0 then 'applied' else 'waived' end,
        admin_note = coalesce(v_note, v_rec.admin_note),
        reviewed_by = auth.uid(),
        reviewed_at = now()
    where id = v_rec.id
    returning * into v_rec;
  else
    raise exception '不支持的操作类型' using errcode = '22023';
  end if;

  return jsonb_build_object(
    'id', v_rec.id,
    'status', v_rec.status,
    'applied_points', v_rec.applied_points
  );
end;
$$;

revoke all on function public.admin_list_inventory_accountability(uuid, uuid, text),
  public.admin_manage_inventory_accountability(uuid, text, numeric, text)
from public, anon;
grant execute on function public.admin_list_inventory_accountability(uuid, uuid, text),
  public.admin_manage_inventory_accountability(uuid, text, numeric, text)
to authenticated;

-- ============================================================================
-- 11. Upgrade get_inventory_period_context with In-Transit Items & Dirty-Data Flags
-- ============================================================================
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
  v_in_transit jsonb;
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

  select max(prior.submitted_at) into v_store_prev_submitted_at
  from public.tasks prior
  where prior.store_id = p_store_id
    and prior.task_type = 'inventory'
    and prior.status = 'submitted'
    and (p_task_id is null or prior.id <> p_task_id)
    and (v_task.linked_v2_task_id is null or prior.linked_v2_task_id is distinct from v_task.linked_v2_task_id)
    and prior.submitted_at < v_end_at;

  with ranked_prior as (
    select
      ti.product_id,
      coalesce(ti.product_snapshot ->> 'name', '') as product_name,
      coalesce(ti.product_snapshot ->> 'spec', '') as spec,
      coalesce(ti.product_snapshot ->> 'count_unit', '') as count_unit,
      ti.quantity,
      ti.status as item_status,
      ti.exclude_from_baseline,
      ti.anomaly_reason_code,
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
      'exclude_from_baseline', coalesce(exclude_from_baseline, false),
      'anomaly_reason_code', anomaly_reason_code,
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

  select coalesce(jsonb_agg(jsonb_build_object(
    'id', it.id,
    'product_id', it.product_id,
    'product_name', it.product_name_snapshot,
    'source_platform', it.source_platform,
    'ordered_at', it.ordered_at,
    'deadline_at', it.deadline_at,
    'status', case when it.status = 'in_transit' and it.deadline_at < now() then 'overdue_pending' else it.status end
  ) order by it.ordered_at asc), '[]'::jsonb)
  into v_in_transit
  from public.procurement_in_transit_items it
  where it.store_id = p_store_id
    and it.status in ('in_transit', 'overdue_pending');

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
    'in_transit_items', v_in_transit,
    'settings', v_settings
  );
end;
$$;
