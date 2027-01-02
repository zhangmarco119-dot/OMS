-- Shared per-store default viewing order for inventory sheets with explicit
-- `pinned_keys` tracking so only items manually dragged by a user keep their
-- custom position regardless of quantity, while all other untouched zero-quantity
-- items automatically sort to the bottom.
--
-- Replacing the old per-account `inventory_view_orders` table with a fresh
-- store-shared table also cleanly resets legacy full-sheet snapshots.

create table if not exists public.inventory_store_view_orders (
  store_id uuid primary key references public.stores(id) on delete cascade,
  ordered_keys text[] not null default '{}'::text[],
  pinned_keys text[] not null default '{}'::text[],
  updated_by uuid references public.profiles(id) on delete set null,
  updated_at timestamptz not null default now()
);

alter table public.inventory_store_view_orders enable row level security;

drop policy if exists inventory_store_view_orders_select on public.inventory_store_view_orders;
create policy inventory_store_view_orders_select
  on public.inventory_store_view_orders for select to authenticated
  using (public.has_store_access(store_id));

drop policy if exists inventory_store_view_orders_insert on public.inventory_store_view_orders;
create policy inventory_store_view_orders_insert
  on public.inventory_store_view_orders for insert to authenticated
  with check (public.has_store_access(store_id));

drop policy if exists inventory_store_view_orders_update on public.inventory_store_view_orders;
create policy inventory_store_view_orders_update
  on public.inventory_store_view_orders for update to authenticated
  using (public.has_store_access(store_id))
  with check (public.has_store_access(store_id));

create or replace function public.get_store_inventory_view_order(p_store_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
stable
as $$
declare
  v_row public.inventory_store_view_orders%rowtype;
begin
  if auth.uid() is null or not public.has_store_access(p_store_id) then
    raise exception 'store access required' using errcode = '42501';
  end if;

  select * into v_row
  from public.inventory_store_view_orders
  where store_id = p_store_id;

  return jsonb_build_object(
    'ordered_keys', coalesce(v_row.ordered_keys, '{}'::text[]),
    'pinned_keys', coalesce(v_row.pinned_keys, '{}'::text[]),
    'updated_at', v_row.updated_at
  );
end;
$$;

create or replace function public.save_store_inventory_view_order(
  p_store_id uuid,
  p_ordered_keys text[],
  p_pinned_keys text[] default '{}'::text[]
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_ordered text[];
  v_pinned text[];
  v_updated_at timestamptz;
begin
  if auth.uid() is null or not public.has_store_access(p_store_id) then
    raise exception 'store access required' using errcode = '42501';
  end if;

  select coalesce(array_agg(entry order by first_pos), '{}'::text[])
  into v_ordered
  from (
    select key_val as entry, min(pos) as first_pos
    from unnest(coalesce(p_ordered_keys, '{}'::text[])) with ordinality as t(key_val, pos)
    where key_val is not null and btrim(key_val) <> '' and char_length(key_val) <= 200
    group by key_val
    order by min(pos)
    limit 2000
  ) deduped;

  select coalesce(array_agg(entry order by first_pos), '{}'::text[])
  into v_pinned
  from (
    select key_val as entry, min(pos) as first_pos
    from unnest(coalesce(p_pinned_keys, '{}'::text[])) with ordinality as t(key_val, pos)
    where key_val is not null and btrim(key_val) <> '' and char_length(key_val) <= 200
    group by key_val
    order by min(pos)
    limit 2000
  ) deduped_pinned;

  insert into public.inventory_store_view_orders (store_id, ordered_keys, pinned_keys, updated_by, updated_at)
  values (p_store_id, v_ordered, v_pinned, auth.uid(), now())
  on conflict (store_id) do update set
    ordered_keys = excluded.ordered_keys,
    pinned_keys = excluded.pinned_keys,
    updated_by = excluded.updated_by,
    updated_at = now()
  returning updated_at into v_updated_at;

  return jsonb_build_object(
    'ordered_keys', v_ordered,
    'pinned_keys', v_pinned,
    'updated_at', v_updated_at
  );
end;
$$;

revoke all on function public.get_store_inventory_view_order(uuid),
  public.save_store_inventory_view_order(uuid, text[], text[])
from public, anon, authenticated;

grant execute on function public.get_store_inventory_view_order(uuid),
  public.save_store_inventory_view_order(uuid, text[], text[])
to authenticated;
