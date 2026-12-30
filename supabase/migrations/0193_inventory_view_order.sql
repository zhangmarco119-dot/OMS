-- Persistent per-user, per-store default viewing order for inventory sheets.
-- Supports partial/subset sheets seamlessly by merging relative item order on the client.

create table if not exists public.inventory_view_orders (
  profile_id uuid not null references public.profiles(id) on delete cascade,
  store_id uuid not null references public.stores(id) on delete cascade,
  ordered_keys text[] not null default '{}'::text[],
  updated_at timestamptz not null default now(),
  primary key (profile_id, store_id)
);

create index if not exists inventory_view_orders_store_idx
  on public.inventory_view_orders (store_id, profile_id);

alter table public.inventory_view_orders enable row level security;

drop policy if exists inventory_view_orders_select_own on public.inventory_view_orders;
create policy inventory_view_orders_select_own
  on public.inventory_view_orders for select to authenticated
  using (profile_id = auth.uid() and public.has_store_access(store_id));

drop policy if exists inventory_view_orders_insert_own on public.inventory_view_orders;
create policy inventory_view_orders_insert_own
  on public.inventory_view_orders for insert to authenticated
  with check (profile_id = auth.uid() and public.has_store_access(store_id));

drop policy if exists inventory_view_orders_update_own on public.inventory_view_orders;
create policy inventory_view_orders_update_own
  on public.inventory_view_orders for update to authenticated
  using (profile_id = auth.uid() and public.has_store_access(store_id))
  with check (profile_id = auth.uid() and public.has_store_access(store_id));

create or replace function public.get_inventory_view_order(p_store_id uuid)
returns text[]
language plpgsql
security definer
set search_path = public
stable
as $$
declare
  v_keys text[];
begin
  if auth.uid() is null or not public.has_store_access(p_store_id) then
    raise exception 'store access required' using errcode = '42501';
  end if;

  select ordered_keys into v_keys
  from public.inventory_view_orders
  where profile_id = auth.uid()
    and store_id = p_store_id;

  return coalesce(v_keys, '{}'::text[]);
end;
$$;

create or replace function public.save_inventory_view_order(
  p_store_id uuid,
  p_ordered_keys text[]
)
returns text[]
language plpgsql
security definer
set search_path = public
as $$
declare
  v_cleaned text[];
begin
  if auth.uid() is null or not public.has_store_access(p_store_id) then
    raise exception 'store access required' using errcode = '42501';
  end if;

  -- Deduplicate while preserving first-seen order and cap at 2000 keys
  select coalesce(array_agg(entry order by first_pos), '{}'::text[])
  into v_cleaned
  from (
    select key_val as entry, min(pos) as first_pos
    from unnest(coalesce(p_ordered_keys, '{}'::text[])) with ordinality as t(key_val, pos)
    where key_val is not null and btrim(key_val) <> '' and char_length(key_val) <= 200
    group by key_val
    order by min(pos)
    limit 2000
  ) deduped;

  insert into public.inventory_view_orders (profile_id, store_id, ordered_keys, updated_at)
  values (auth.uid(), p_store_id, v_cleaned, now())
  on conflict (profile_id, store_id) do update set
    ordered_keys = excluded.ordered_keys,
    updated_at = now();

  return v_cleaned;
end;
$$;

revoke all on function public.get_inventory_view_order(uuid),
  public.save_inventory_view_order(uuid, text[])
from public, anon, authenticated;

grant execute on function public.get_inventory_view_order(uuid),
  public.save_inventory_view_order(uuid, text[])
to authenticated;
