-- Public-safe store schedule board showing today and upcoming shifts for
-- employees who belong to a DingTalk attendance group.
create table if not exists public.attendance_group_members (
  id uuid primary key default gen_random_uuid(),
  corp_id text not null,
  store_id uuid not null references public.stores(id) on delete cascade,
  profile_id uuid references public.profiles(id) on delete set null,
  dingtalk_user_id text not null,
  employee_name text not null,
  group_id text not null,
  group_name text not null,
  in_group boolean not null default true,
  checked_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (corp_id, store_id, dingtalk_user_id)
);

create index if not exists attendance_group_members_store_active_idx
  on public.attendance_group_members (store_id, in_group);

alter table public.attendance_group_members enable row level security;
revoke all on public.attendance_group_members from public, anon, authenticated;
grant all on public.attendance_group_members to service_role;

create table if not exists public.attendance_schedule_entries (
  id uuid primary key default gen_random_uuid(),
  corp_id text not null,
  store_id uuid not null references public.stores(id) on delete cascade,
  profile_id uuid references public.profiles(id) on delete set null,
  dingtalk_user_id text not null,
  employee_name text not null,
  group_id text not null,
  group_name text not null,
  schedule_date date not null,
  shift_id text,
  shift_name text not null,
  is_rest boolean not null default false,
  synced_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (corp_id, store_id, dingtalk_user_id, schedule_date)
);

create index if not exists attendance_schedule_entries_store_date_idx
  on public.attendance_schedule_entries (store_id, schedule_date);

alter table public.attendance_schedule_entries enable row level security;
revoke all on public.attendance_schedule_entries from public, anon, authenticated;
grant all on public.attendance_schedule_entries to service_role;

-- Returns only public-safe schedule information (employee name and shift name)
-- for today and future dates within the caller's authorized store scope.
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
  v_allowed_store_ids uuid[];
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

  if v_profile.role = 'admin' then
    select coalesce(array_agg(distinct s.id order by s.id), '{}'::uuid[])
    into v_allowed_store_ids
    from public.admin_store_access a
    join public.stores s on s.id = a.store_id and s.is_active = true
    where a.admin_profile_id = v_uid;
  else
    select coalesce(array_agg(distinct s.id order by s.id), '{}'::uuid[])
    into v_allowed_store_ids
    from (
      select v_profile.store_id as store_id where v_profile.store_id is not null
      union
      select psa.store_id from public.profile_store_access psa where psa.profile_id = v_uid
      union
      select p.store_id
      from public.profile_store_assignment_periods p
      where p.profile_id = v_uid
        and p.effective_from <= v_today
        and (p.effective_to is null or p.effective_to > v_today)
    ) scoped
    join public.stores s on s.id = scoped.store_id and s.is_active = true;
  end if;

  if p_store_id is not null then
    if not (p_store_id = any(v_allowed_store_ids)) then
      raise exception '没有该门店的排班查看权限' using errcode = '42501';
    end if;
    v_selected_store_id := p_store_id;
  elsif v_profile.store_id is not null
    and (v_profile.store_id = any(v_allowed_store_ids))
    and public.store_is_operating_on(v_profile.store_id, v_today) then
    v_selected_store_id := v_profile.store_id;
  else
    select s.id into v_selected_store_id
    from public.stores s
    where s.id = any(v_allowed_store_ids)
    order by public.store_is_operating_on(s.id, v_today) desc, s.name asc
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
  where s.id = any(v_allowed_store_ids);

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
