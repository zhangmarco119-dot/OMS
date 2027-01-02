-- Enhance system operation logs:
-- 1. Rich human-readable Chinese summaries (eliminating raw UUIDs for tasks, work hours, penalties, payslips, tax records).
-- 2. Suppress empty / updated_at-only no-op UPDATE logs to reduce noise.
-- 3. Extend audit trigger coverage to product_feedback, store_business_closures, payroll_employee_rules,
--    payroll_store_revenue_inputs, and inventory_ai_settings (without storing raw salary or secret values).
-- 4. Add composite indexes for fast cursor pagination and key-operation filtering.

create index if not exists system_operation_logs_occurred_id_idx
  on public.system_operation_logs (occurred_at desc, id desc);

create index if not exists system_operation_logs_operation_occurred_idx
  on public.system_operation_logs (operation, occurred_at desc);

create or replace function public.capture_system_operation_log()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_data jsonb := case when tg_op = 'DELETE' then to_jsonb(old) else to_jsonb(new) end;
  v_old jsonb := case when tg_op = 'INSERT' then '{}'::jsonb else to_jsonb(old) end;
  v_actor uuid := auth.uid();
  v_profile public.profiles%rowtype;
  v_store_id uuid;
  v_entity_id uuid;
  v_target_profile_id uuid;
  v_target_name text;
  v_module text;
  v_label text;
  v_operation text := case tg_op when 'INSERT' then 'created' when 'UPDATE' then 'updated' else 'deleted' end;
  v_summary text;
  v_changed_fields jsonb := '[]'::jsonb;
  v_meaningful_count integer := 0;
  v_store_name text;
  v_before_status text;
  v_after_status text;
  v_before_active boolean;
  v_after_active boolean;
begin
  if v_actor is null then
    if tg_op = 'DELETE' then return old; else return new; end if;
  end if;

  select * into v_profile from public.profiles where id = v_actor;
  if v_profile.id is null then
    if tg_op = 'DELETE' then return old; else return new; end if;
  end if;

  begin v_store_id := nullif(v_data->>'store_id', '')::uuid; exception when others then v_store_id := null; end;
  begin v_entity_id := nullif(v_data->>'id', '')::uuid; exception when others then v_entity_id := null; end;
  begin
    v_target_profile_id := case
      when tg_table_name = 'profiles' then nullif(v_data->>'id', '')::uuid
      else nullif(v_data->>'profile_id', '')::uuid
    end;
  exception when others then
    v_target_profile_id := null;
  end;

  v_entity_id := coalesce(
    v_entity_id,
    case when tg_table_name = 'profiles' then nullif(v_data->>'id', '')::uuid else null end,
    case when tg_table_name = 'v2_notice_stores' then nullif(v_data->>'notice_id', '')::uuid else null end,
    case when tg_table_name = 'v2_sop_stores' then nullif(v_data->>'sop_id', '')::uuid else null end
  );

  if tg_table_name = 'tax_reporting_people' then
    begin v_store_id := nullif(v_data->>'reporting_store_id', '')::uuid; exception when others then v_store_id := null; end;
    v_target_name := nullif(btrim(v_data->>'full_name'), '');
  elsif tg_table_name = 'tax_reporting_monthly_salaries' then
    select reporting_store_id, id, nullif(btrim(full_name), '')
    into v_store_id, v_entity_id, v_target_name
    from public.tax_reporting_people
    where id = (v_data->>'person_id')::uuid;
  elsif tg_table_name in ('payroll_payslips', 'payroll_overtime_requests', 'payroll_penalties', 'payroll_employee_rules') and v_target_profile_id is not null then
    select nullif(btrim(display_name), ''), coalesce(v_store_id, store_id)
    into v_target_name, v_store_id
    from public.profiles
    where id = v_target_profile_id;
  elsif tg_table_name = 'profiles' then
    v_target_name := nullif(btrim(v_data->>'display_name'), '');
  end if;

  if v_target_name is null and v_target_profile_id is not null then
    select nullif(btrim(display_name), '') into v_target_name from public.profiles where id = v_target_profile_id;
  end if;

  v_before_status := nullif(v_old->>'status', '');
  v_after_status := nullif(v_data->>'status', '');

  if tg_table_name in ('products', 'profiles') then
    begin v_before_active := (v_old->>'is_active')::boolean; exception when others then v_before_active := null; end;
    begin v_after_active := (v_data->>'is_active')::boolean; exception when others then v_after_active := null; end;
    if tg_op = 'UPDATE' and v_before_active is distinct from v_after_active then
      if tg_table_name = 'products' then
        v_before_status := case when v_before_active then 'active' else 'archived' end;
        v_after_status := case when v_after_active then 'active' else 'archived' end;
      else
        v_before_status := case when v_before_active then 'enabled' else 'disabled' end;
        v_after_status := case when v_after_active then 'enabled' else 'disabled' end;
      end if;
    end if;
  end if;

  if tg_op = 'UPDATE' then
    select coalesce(jsonb_agg(field order by field), '[]'::jsonb), count(*)
    into v_changed_fields, v_meaningful_count
    from (
      select key as field
      from jsonb_object_keys(v_data || v_old) key
      where v_old->key is distinct from v_data->key
        and key !~* '(password|token|secret|key|content|body|snapshot|image|object_path|metadata|email)'
        and key not in ('updated_at', 'last_modified_by')
    ) changed;

    -- Skip pure timestamp touch no-op updates
    if v_meaningful_count = 0 and v_before_status is not distinct from v_after_status then
      return new;
    end if;
  end if;

  v_module := case tg_table_name
    when 'tasks' then 'inventory_order'
    when 'arrival_reports' then 'arrival'
    when 'v2_tasks' then 'task'
    when 'v2_task_templates' then 'task_template'
    when 'v2_notices' then 'notice'
    when 'v2_sops' then 'sop'
    when 'payroll_payslips' then 'payroll'
    when 'payroll_employee_rules' then 'payroll'
    when 'payroll_store_revenue_inputs' then 'payroll'
    when 'tax_reporting_people' then 'tax_accounting'
    when 'tax_reporting_monthly_salaries' then 'tax_accounting'
    when 'tax_reporting_store_settings' then 'tax_accounting'
    when 'products' then 'product'
    when 'product_feedback' then 'product'
    when 'profiles' then 'account'
    when 'store_business_closures' then 'store'
    when 'inventory_ai_settings' then 'inventory_order'
    when 'payroll_overtime_requests' then 'work_hours'
    when 'payroll_penalties' then 'penalty'
    when 'operation_reports' then 'operation_report'
    when 'operation_report_templates' then 'operation_report_template'
    else tg_table_name
  end;

  select name into v_store_name from public.stores where id = v_store_id;

  v_label := case tg_table_name
    when 'tasks' then
      case v_data->>'task_type'
        when 'inventory' then '点货单'
        when 'order' then '订货单'
        else '盘点/订货单'
      end || coalesce('（' || left(coalesce(v_data->>'submitted_at', v_data->>'created_at', ''), 10) || '）', '')
    when 'payroll_payslips' then
      coalesce(left(v_data->>'payroll_month', 7), '') || coalesce(' ' || v_target_name, '') || ' 工资单'
    when 'payroll_overtime_requests' then
      coalesce(v_target_name || ' ', '') || coalesce(v_data->>'overtime_date', '') || ' 工时登记（' || coalesce(v_data->>'hours', '0') || 'h）'
    when 'payroll_penalties' then
      coalesce(v_target_name || ' ', '') || coalesce(v_data->>'event_date', '') || ' ' ||
      case v_data->>'level'
        when 'reminder' then '口头提醒'
        when 'warning' then '一般警告'
        when 'formal_warning' then '书面警告'
        when 'serious' then '严重违纪'
        else '纪律处罚'
      end
    when 'payroll_employee_rules' then
      coalesce(v_target_name || ' ', '') || '薪资参数配置'
    when 'payroll_store_revenue_inputs' then
      coalesce(v_store_name || ' ', '') || coalesce(left(v_data->>'as_of_date', 7), '') || ' 营收录入'
    when 'tax_reporting_monthly_salaries' then
      coalesce(left(v_data->>'payroll_month', 7), '') || coalesce(' ' || v_target_name, '') || ' 报税薪资登记'
    when 'tax_reporting_store_settings' then
      coalesce(v_store_name || ' ', '') || '报税门店设置'
    when 'tax_reporting_people' then
      coalesce(v_target_name || ' · ', '') || '员工信息登记'
    when 'product_feedback' then
      case v_data->>'feedback_type'
        when 'new' then '新品新增申请'
        when 'incorrect' then '货品信息修订申请'
        when 'archived' then '货品归档申请'
        when 'discontinued' then '货品删除申请'
        else '货品反馈'
      end || coalesce('：' || nullif(btrim(coalesce(v_data->'original_snapshot'->>'name', v_data->'suggested_changes'->>'name', '')), ''), '')
    when 'store_business_closures' then
      coalesce(v_store_name || ' ', '') ||
      case when nullif(v_data->>'reopened_from', '') is not null then '恢复营业设置（' || (v_data->>'reopened_from') || '）'
           else '关店设置（' || coalesce(v_data->>'closed_from', '') || '）'
      end
    when 'inventory_ai_settings' then
      'AI 盘点分析配置'
    else
      coalesce(
        nullif(btrim(v_data->>'title'), ''),
        nullif(btrim(v_data->>'name'), ''),
        nullif(btrim(v_data->>'display_name'), ''),
        nullif(btrim(v_data->>'report_no'), ''),
        nullif(btrim(v_data->>'username'), ''),
        '业务记录'
      )
  end;

  v_summary := left(btrim(v_label), 140);

  insert into public.system_operation_logs(
    actor_id, actor_name_snapshot, actor_username_snapshot, actor_role_snapshot,
    actor_employment_type_snapshot, store_id, module, operation, entity_type,
    entity_id, summary, metadata
  ) values (
    v_actor, v_profile.display_name, v_profile.username, v_profile.role,
    v_profile.employment_type, v_store_id, v_module, v_operation, tg_table_name,
    v_entity_id, v_summary,
    jsonb_strip_nulls(jsonb_build_object(
      'beforeStatus', v_before_status,
      'afterStatus', v_after_status,
      'changedFields', case when jsonb_array_length(v_changed_fields) > 0 then v_changed_fields else null end,
      'storeName', v_store_name,
      'targetProfileId', v_target_profile_id,
      'targetDisplayName', v_target_name,
      'reportDate', coalesce(v_data->>'report_date', v_data->>'arrival_date', v_data->>'event_date', v_data->>'overtime_date', v_data->>'as_of_date', v_data->>'payroll_month'),
      'taskType', v_data->>'task_type',
      'entityLabel', v_summary
    ))
  );

  if tg_op = 'DELETE' then return old; else return new; end if;
end;
$$;

revoke all on function public.capture_system_operation_log() from public, anon, authenticated;

do $$
declare
  v_table text;
begin
  foreach v_table in array array[
    'product_feedback',
    'store_business_closures',
    'payroll_employee_rules',
    'payroll_store_revenue_inputs',
    'inventory_ai_settings'
  ] loop
    if to_regclass('public.' || v_table) is not null then
      execute format('drop trigger if exists %I on public.%I', 'audit_' || v_table, v_table);
      execute format(
        'create trigger %I after insert or update or delete on public.%I for each row execute function public.capture_system_operation_log()',
        'audit_' || v_table,
        v_table
      );
    end if;
  end loop;
end $$;
