import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.51.0';

import { normalizeAttendanceBundle, type AttendanceBindingInput } from './attendance-normalizer.ts';
import { chunk, DingTalkApiError, DingTalkClient } from './dingtalk-client.ts';
import { loadDingTalkEnterpriseConfigs } from './enterprise-config.ts';
import { eachDate, limitScheduledDates, scheduledAttendanceStart, selectIncrementalDates, selectUncoveredBindingDates, shouldForceRequestedRange } from './incremental-plan.ts';
import {
  buildScheduleBoardEntries,
  buildShiftNameMap,
  extractObservedUserGroups,
  findMissingShiftIds,
  type DingTalkGroupSummary,
  type DingTalkShiftDefinition,
  type ScheduleGroupMemberInput,
} from './schedule-board.ts';
import { summarizeAttendanceSync } from './sync-result.ts';
import { attendanceReservationErrorCode } from './reservation-error.ts';

type AttendanceAction =
  | { action: 'refresh-directory'; rootDepartmentIds?: string[] }
  | { action: 'sync'; month?: string; profileId?: string; profileIds?: string[]; storeId?: string }
  | { action: 'sync-schedules'; days?: number; forceMemberRefresh?: boolean; storeId?: string }
  | { action: 'scheduled-schedule-sync'; days?: number }
  | { action: 'report-sync'; date: string; storeId: string }
  | { action: 'scheduled-sync'; mode?: 'incremental' }
  | { action: 'retry-job'; jobId: string };

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type, x-storehub-contract, x-storehub-cron-secret, x-storehub-release',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), {
  status,
  headers: { ...corsHeaders, 'Content-Type': 'application/json' },
});

const requiredEnv = (key: string) => {
  const value = Deno.env.get(key)?.trim();
  if (!value) throw new Error(`Missing ${key}`);
  return value;
};

const optionalEnv = (key: string, fallback = '') => Deno.env.get(key)?.trim() || fallback;
const monthPattern = /^\d{4}-(0[1-9]|1[0-2])$/;
const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const unique = <T>(items: T[]) => [...new Set(items)];
const datePart = (date: Date, timezone: string) => new Intl.DateTimeFormat('en-CA', { timeZone: timezone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(date);
const addDays = (isoDate: string, delta: number) => new Date(new Date(`${isoDate}T00:00:00Z`).getTime() + delta * 86_400_000).toISOString().slice(0, 10);
const monthEnd = (month: string) => new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5, 7)), 0)).toISOString().slice(0, 10);
const publicError = (error: unknown) => {
  if (error instanceof DingTalkApiError) {
    if (error.code === 'DAILY_API_LIMIT') return '今日钉钉接口调用已达到安全上限，请明日再同步。';
    if (error.code === 'SYNC_API_RESERVATION_FAILED') return '系统未能保存考勤同步调用记录，请管理员检查同步服务。';
    if (error.code === 'TIMEOUT' || error.code === 'NETWORK_ERROR') return '钉钉服务暂时无法连接，请稍后重试。';
    if (error.code.startsWith('HTTP_') || error.retryable) return '钉钉服务繁忙，本次同步已记录，可稍后重试。';
    return `钉钉接口未能完成请求（${error.code}）。`;
  }
  if (error instanceof Error && error.message.includes('DINGTALK_DAILY_API_LIMIT')) return '今日钉钉接口调用已达到安全上限，请明日再同步。';
  return '考勤同步暂时无法完成，请查看同步日志。';
};

Deno.serve(async (request) => {
  if (request.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders });
  if (request.method !== 'POST') return json({ error: 'Method not allowed' }, 405);

  const supabaseUrl = requiredEnv('SUPABASE_URL');
  const anonKey = requiredEnv('SUPABASE_ANON_KEY');
  const serviceRoleKey = requiredEnv('SUPABASE_SERVICE_ROLE_KEY');
  const timezone = optionalEnv('DINGTALK_ENTERPRISE_TIMEZONE', 'Asia/Shanghai');
  const adminClient = createClient(supabaseUrl, serviceRoleKey, { auth: { persistSession: false } });

  let payload: AttendanceAction;
  try { payload = await request.json() as AttendanceAction; }
  catch { return json({ error: '请求内容格式不正确。' }, 400); }

  const cronSecret = optionalEnv('DINGTALK_CRON_SECRET');
  const isScheduled = payload.action === 'scheduled-sync' || payload.action === 'scheduled-schedule-sync';
  const suppliedCronSecret = request.headers.get('x-storehub-cron-secret') ?? '';
  let actorId: string | null = null;
  let allowedStoreIds: string[] = [];

  if (isScheduled) {
    let authenticated = false;
    if (cronSecret && suppliedCronSecret.length === cronSecret.length) {
      const left = new TextEncoder().encode(suppliedCronSecret);
      const right = new TextEncoder().encode(cronSecret);
      let difference = 0;
      left.forEach((value, index) => { difference |= value ^ right[index]; });
      authenticated = difference === 0;
    }
    if (!authenticated && suppliedCronSecret) {
      const verification = await adminClient.rpc('verify_attendance_cron_token', { p_token: suppliedCronSecret });
      authenticated = verification.error === null && verification.data === true;
    }
    if (!authenticated) return json({ error: 'Scheduled sync authentication failed' }, 401);
  } else {
    const authorization = request.headers.get('Authorization');
    if (!authorization) return json({ error: '请先登录。' }, 401);
    const userClient = createClient(supabaseUrl, anonKey, { global: { headers: { Authorization: authorization } }, auth: { persistSession: false } });
    const { data: authUser, error: authError } = await userClient.auth.getUser();
    if (authError || !authUser.user) return json({ error: '登录状态已失效，请重新登录。' }, 401);
    const { data: profile, error: profileError } = await adminClient.from('profiles').select('id,role,store_id,is_active,deleted_at').eq('id', authUser.user.id).single();
    if (profileError || !profile || profile.role !== 'admin' || !profile.is_active || profile.deleted_at) {
      return json({ error: payload.action === 'sync-schedules' ? '仅管理员可以手动同步排班。' : '当前账号没有考勤管理权限。' }, 403);
    }
    actorId = profile.id;
    const [adminAccess, profileAccess] = await Promise.all([
      adminClient.from('admin_store_access').select('store_id').eq('admin_profile_id', profile.id),
      adminClient.from('profile_store_access').select('store_id').eq('profile_id', profile.id),
    ]);
    if (adminAccess.error || profileAccess.error) return json({ error: '无法确认管理员门店范围。' }, 500);
    allowedStoreIds = unique([
      ...(adminAccess.data ?? []).map((item) => item.store_id),
      ...(profileAccess.data ?? []).map((item) => item.store_id),
    ].filter(Boolean));
  }

  if (payload.action === 'report-sync') return json({ error: '运营报告已改为直接使用数据库考勤，不再调用钉钉接口。' }, 400);

  let enterpriseConfigs: ReturnType<typeof loadDingTalkEnterpriseConfigs>;
  try {
    enterpriseConfigs = loadDingTalkEnterpriseConfigs((key) => Deno.env.get(key));
  } catch {
    return json({ error: '钉钉服务尚未完成安全配置。' }, 503);
  }
  let apiCallCount = 0;
  const clientByCorp = new Map(enterpriseConfigs.map((config) => [config.corpId, new DingTalkClient(config, {
    maxRetries: 1,
    beforeRequest: async (url) => {
      const endpoint = (() => { try { return new URL(url).pathname; } catch { return 'unknown'; } })();
      const reservation = await adminClient.rpc('reserve_dingtalk_api_call', {
        p_action: payload.action,
        p_corp_id: config.corpId,
        p_endpoint: endpoint,
      });
      if (reservation.error) throw new DingTalkApiError(reservation.error.message, attendanceReservationErrorCode(reservation.error.message), false);
      apiCallCount += 1;
    },
  })]));
  const configByCorp = new Map(enterpriseConfigs.map((config) => [config.corpId, config]));
  const jobCorpId = enterpriseConfigs.length === 1 ? enterpriseConfigs[0].corpId : 'multi-enterprise';

  const syncScheduleBoard = async (options: { days: number; forceMemberRefresh: boolean; storeId?: string | null }) => {
    const startApiCalls = apiCallCount;
    const todayIso = datePart(new Date(), timezone);
    const totalDays = Math.min(Math.max(Math.trunc(options.days || 7), 1), 14);
    const dates = eachDate(todayIso, addDays(todayIso, totalDays - 1));
    const syncedAt = new Date().toISOString();

    const [{ data: mappings, error: mappingError }, { data: closures, error: closureError }] = await Promise.all([
      adminClient.from('dingtalk_store_enterprise_bindings').select('store_id,corp_id').eq('is_active', true),
      adminClient.from('store_business_closures').select('store_id,closed_from,reopened_from'),
    ]);
    if (mappingError || closureError) throw new Error(mappingError?.message ?? closureError?.message ?? '无法读取门店考勤配置。');

    const isStoreOperating = (storeId: string) => !(closures ?? []).some((row) => (
      row.store_id === storeId && row.closed_from <= todayIso && (!row.reopened_from || row.reopened_from > todayIso)
    ));

    const scopedMappings = (mappings ?? []).filter((row) => {
      if (options.storeId && row.store_id !== options.storeId) return false;
      if (!isScheduled && !allowedStoreIds.includes(row.store_id)) return false;
      if (!options.storeId && !isStoreOperating(row.store_id)) return false;
      return clientByCorp.has(row.corp_id);
    });

    if (!scopedMappings.length) {
      return { apiCalls: 0, memberCount: 0, queriedDays: 0, scheduledDays: 0, storeCount: 0 };
    }

    const corpIds = unique(scopedMappings.map((row) => row.corp_id));
    const storeIds = unique(scopedMappings.map((row) => row.store_id));

    const [
      { data: directoryRows, error: dirError },
      { data: bindingRows, error: bindError },
      { data: existingMembers, error: memError },
      { data: shiftCacheRows, error: shiftCacheError },
    ] = await Promise.all([
      adminClient.from('dingtalk_employee_directory').select('corp_id,dingtalk_user_id,display_name').in('corp_id', corpIds).eq('is_active', true),
      adminClient.from('dingtalk_employee_bindings').select('corp_id,store_id,profile_id,dingtalk_user_id').in('store_id', storeIds).eq('binding_status', 'active'),
      adminClient.from('attendance_group_members').select('corp_id,store_id,dingtalk_user_id,profile_id,employee_name,group_id,group_name,in_group,checked_at').in('store_id', storeIds),
      adminClient.from('attendance_shift_cache').select('corp_id,shift_id,shift_name').in('corp_id', corpIds),
    ]);
    if (dirError || bindError || memError || shiftCacheError) {
      throw new Error(dirError?.message ?? bindError?.message ?? memError?.message ?? shiftCacheError?.message ?? '无法读取考勤组成员信息。');
    }

    const boundProfileIds = unique((bindingRows ?? []).map((row) => row.profile_id).filter(Boolean));
    const { data: boundProfiles, error: profError } = boundProfileIds.length
      ? await adminClient.from('profiles').select('id,display_name,is_active,deleted_at').in('id', boundProfileIds)
      : { data: [], error: null };
    if (profError) throw new Error(profError.message);
    const activeProfileById = new Map((boundProfiles ?? []).filter((p) => p.is_active && !p.deleted_at).map((p) => [p.id, p]));

    let totalScheduledDays = 0;
    let totalQueriedDays = 0;
    let totalInGroupMembers = 0;
    const memberCacheTtlMs = 7 * 24 * 60 * 60_000;

    for (const corpId of corpIds) {
      const client = clientByCorp.get(corpId);
      if (!client) continue;
      const corpStores = scopedMappings.filter((m) => m.corp_id === corpId).map((m) => m.store_id);
      const corpDirectory = (directoryRows ?? []).filter((row) => row.corp_id === corpId);
      const corpBindings = (bindingRows ?? []).filter((row) => row.corp_id === corpId && corpStores.includes(row.store_id));

      await client.getAccessToken();

      // 1) Query today + future schedules sequentially and early-stop after 2 consecutive empty future days.
      const { queriedDates, schedules: rawSchedules } = await client.listSchedulesForDatesEarlyStop(dates, {
        maxConsecutiveEmptyFutureDays: 2,
        todayIso,
      });
      totalQueriedDays += queriedDates.length;

      // 2) Reuse cached shift definitions from DB; only call getsimplegroups when an unknown class_id appears or forced.
      const cachedShifts = (shiftCacheRows ?? [])
        .filter((row) => row.corp_id === corpId)
        .map((row) => ({ shiftId: row.shift_id, shiftName: row.shift_name }));
      let shiftNameById = buildShiftNameMap([], [], cachedShifts);
      const missingShiftIds = findMissingShiftIds(rawSchedules, shiftNameById);
      let simpleGroups: DingTalkGroupSummary[] = [];
      if (options.forceMemberRefresh || missingShiftIds.length > 0) {
        simpleGroups = await client.listSimpleGroups();
      }
      const groupNameById = new Map(simpleGroups.map((group) => [group.groupId, group.groupName]));
      const extraClasses: DingTalkShiftDefinition[] = [];

      const existingByKey = new Map(
        (existingMembers ?? [])
          .filter((row) => row.corp_id === corpId)
          .map((row) => [`${row.store_id}|${row.dingtalk_user_id}`, row]),
      );

      // 3) Reuse 7-day member cache and free group observations from listschedule; only call getusergroup when needed.
      const observedGroups = extractObservedUserGroups(rawSchedules);
      const candidateUserIds = unique([
        ...corpDirectory.map((row) => row.dingtalk_user_id),
        ...corpBindings.map((row) => row.dingtalk_user_id),
        ...observedGroups.keys(),
      ]);
      const dirNameByUserId = new Map(corpDirectory.map((row) => [row.dingtalk_user_id, row.display_name]));

      const memberRefreshCutoff = Date.now() - memberCacheTtlMs;
      const userGroupCache = new Map<string, { checkedAt: string; groupId: string; groupName: string } | null>();

      for (const userId of candidateUserIds) {
        const anyExisting = corpStores
          .map((storeId) => existingByKey.get(`${storeId}|${userId}`))
          .find(Boolean);
        const observedGroupId = observedGroups.get(userId);

        if (!options.forceMemberRefresh && observedGroupId) {
          userGroupCache.set(userId, {
            checkedAt: syncedAt,
            groupId: observedGroupId,
            groupName: groupNameById.get(observedGroupId) || (anyExisting?.group_id === observedGroupId ? anyExisting.group_name : '') || '考勤组',
          });
          continue;
        }

        const freshEnough = !options.forceMemberRefresh
          && anyExisting
          && new Date(anyExisting.checked_at).getTime() > memberRefreshCutoff;
        if (freshEnough && anyExisting) {
          userGroupCache.set(
            userId,
            anyExisting.in_group
              ? { checkedAt: anyExisting.checked_at, groupId: anyExisting.group_id, groupName: anyExisting.group_name }
              : { checkedAt: anyExisting.checked_at, groupId: '', groupName: '' },
          );
          continue;
        }

        const ug = await client.getUserGroup(userId);
        if (ug?.classes.length) extraClasses.push(...ug.classes);
        userGroupCache.set(
          userId,
          ug ? { checkedAt: syncedAt, groupId: ug.groupId, groupName: ug.groupName } : { checkedAt: syncedAt, groupId: '', groupName: '' },
        );
      }

      shiftNameById = buildShiftNameMap(simpleGroups, extraClasses, cachedShifts);
      const learnedShifts = [
        ...simpleGroups.flatMap((group) => group.classes),
        ...extraClasses,
      ];
      if (learnedShifts.length) {
        const shiftRows = [...new Map(learnedShifts.map((shift) => [shift.classId, shift])).values()].map((shift) => ({
          corp_id: corpId,
          shift_id: shift.classId,
          shift_name: shift.className,
          updated_at: syncedAt,
        }));
        for (const batch of chunk(shiftRows, 50)) {
          await adminClient.from('attendance_shift_cache').upsert(batch, { onConflict: 'corp_id,shift_id' });
        }
      }

      for (const storeId of corpStores) {
        const storeBindings = corpBindings.filter((row) => row.store_id === storeId);
        const bindingByUserId = new Map(storeBindings.map((row) => [row.dingtalk_user_id, row]));

        const membersWithCheckedAt = candidateUserIds.flatMap((userId) => {
          const binding = bindingByUserId.get(userId);
          const profile = binding ? activeProfileById.get(binding.profile_id) : undefined;
          if (binding && !profile) return [];
          const ug = userGroupCache.get(userId);
          const employeeName = profile?.display_name || dirNameByUserId.get(userId) || '';
          if (!employeeName) return [];
          return [{
            checkedAt: ug?.checkedAt ?? syncedAt,
            member: {
              corpId,
              dingtalkUserId: userId,
              employeeName,
              groupId: ug?.groupId ?? '',
              groupName: ug?.groupName ?? '',
              inGroup: Boolean(ug?.groupId),
              profileId: profile?.id ?? null,
              storeId,
            } satisfies ScheduleGroupMemberInput,
          }];
        });

        const memberUpserts = membersWithCheckedAt.map(({ checkedAt, member }) => ({
          checked_at: checkedAt,
          corp_id: member.corpId,
          dingtalk_user_id: member.dingtalkUserId,
          employee_name: member.employeeName,
          group_id: member.groupId,
          group_name: member.groupName,
          in_group: member.inGroup,
          profile_id: member.profileId,
          store_id: member.storeId,
          updated_at: syncedAt,
        }));
        for (const batch of chunk(memberUpserts, 50)) {
          const { error } = await adminClient.from('attendance_group_members').upsert(batch, { onConflict: 'corp_id,store_id,dingtalk_user_id' });
          if (error) throw new Error(error.message);
        }

        const members = membersWithCheckedAt.map((item) => item.member);
        const inGroupUserIds = new Set(members.filter((m) => m.inGroup).map((m) => m.dingtalkUserId));
        totalInGroupMembers += inGroupUserIds.size;

        const staleMemberIds = (existingMembers ?? [])
          .filter((row) => row.corp_id === corpId && row.store_id === storeId && !candidateUserIds.includes(row.dingtalk_user_id))
          .map((row) => row.dingtalk_user_id);
        if (staleMemberIds.length) {
          await adminClient.from('attendance_group_members')
            .update({ checked_at: syncedAt, in_group: false, updated_at: syncedAt })
            .eq('corp_id', corpId).eq('store_id', storeId).in('dingtalk_user_id', staleMemberIds);
        }

        const built = buildScheduleBoardEntries({
          corpId,
          dates: queriedDates,
          members,
          rawSchedules,
          shiftNameById,
          storeId,
          syncedAt,
        });
        totalScheduledDays += built.scheduledDates.length;

        for (const batch of chunk(built.entries, 50)) {
          const rows = batch.map((entry) => ({
            corp_id: entry.corpId,
            dingtalk_user_id: entry.dingtalkUserId,
            employee_name: entry.employeeName,
            group_id: entry.groupId,
            group_name: entry.groupName,
            is_rest: entry.isRest,
            profile_id: entry.profileId,
            schedule_date: entry.scheduleDate,
            shift_id: entry.shiftId,
            shift_name: entry.shiftName,
            store_id: entry.storeId,
            synced_at: entry.syncedAt,
            updated_at: entry.syncedAt,
          }));
          const { error } = await adminClient.from('attendance_schedule_entries').upsert(rows, { onConflict: 'corp_id,store_id,dingtalk_user_id,schedule_date' });
          if (error) throw new Error(error.message);
        }

        // Remove stale or previously unscheduled employee rows on scheduled dates.
        for (const scheduledDate of built.scheduledDates) {
          const activeUserIdsForDay = new Set(
            built.entries.filter((entry) => entry.scheduleDate === scheduledDate).map((entry) => entry.dingtalkUserId),
          );
          const { data: existingDayRows } = await adminClient.from('attendance_schedule_entries')
            .select('id,dingtalk_user_id')
            .eq('corp_id', corpId)
            .eq('store_id', storeId)
            .eq('schedule_date', scheduledDate);
          const staleIds = (existingDayRows ?? [])
            .filter((row) => !activeUserIdsForDay.has(row.dingtalk_user_id))
            .map((row) => row.id);
          for (const ids of chunk(staleIds, 100)) {
            await adminClient.from('attendance_schedule_entries').delete().in('id', ids);
          }
        }

        if (built.unscheduledDates.length) {
          await adminClient.from('attendance_schedule_entries')
            .delete()
            .eq('corp_id', corpId)
            .eq('store_id', storeId)
            .in('schedule_date', built.unscheduledDates);
        }

        await adminClient.from('attendance_schedule_entries')
          .delete()
          .eq('corp_id', corpId)
          .eq('store_id', storeId)
          .lt('schedule_date', todayIso);
      }
    }

    const apiCalls = apiCallCount - startApiCalls;
    return { apiCalls, memberCount: totalInGroupMembers, queriedDays: totalQueriedDays, scheduledDays: totalScheduledDays, storeCount: storeIds.length };
  };

  if (payload.action === 'sync-schedules' || payload.action === 'scheduled-schedule-sync') {
    const requestedStore = payload.action === 'sync-schedules' ? payload.storeId ?? null : null;
    if (requestedStore && (!uuidPattern.test(requestedStore) || !allowedStoreIds.includes(requestedStore))) {
      return json({ error: '当前账号无权同步该门店排班。' }, 403);
    }
    const startCalls = apiCallCount;
    try {
      const result = await syncScheduleBoard({
        days: typeof payload.days === 'number' ? payload.days : 7,
        forceMemberRefresh: payload.action === 'sync-schedules' && payload.forceMemberRefresh === true,
        storeId: requestedStore,
      });
      await adminClient.rpc('record_schedule_board_sync_result', {
        p_api_calls: result.apiCalls,
        p_error: null,
        p_status: 'succeeded',
      });
      return json({
        apiCalls: result.apiCalls,
        memberCount: result.memberCount,
        message: result.scheduledDays > 0
          ? `已同步 ${result.scheduledDays} 天排班（考勤组 ${result.memberCount} 人，本次调用 ${result.apiCalls} 次接口）。`
          : `已检查排班（考勤组 ${result.memberCount} 人，本次调用 ${result.apiCalls} 次接口），未来日期暂未发布排班。`,
        queriedDays: result.queriedDays,
        scheduledDays: result.scheduledDays,
        status: 'succeeded',
        storeCount: result.storeCount,
      });
    } catch (error) {
      const message = publicError(error);
      await adminClient.rpc('record_schedule_board_sync_result', {
        p_api_calls: Math.max(0, apiCallCount - startCalls),
        p_error: message,
        p_status: 'failed',
      });
      return json({ error: message }, 502);
    }
  }

  if (payload.action === 'refresh-directory') {
    const { data: job, error: jobError } = await adminClient.from('attendance_sync_jobs').insert({
      corp_id: jobCorpId, sync_type: 'directory', scope_type: 'organization', trigger_type: 'manual', initiated_by: actorId, status: 'running', started_at: new Date().toISOString(),
    }).select('id').single();
    if (jobError || !job) return json({ error: '无法创建通讯录同步任务。' }, 500);
    try {
      const now = new Date().toISOString();
      let employeeCount = 0;
      for (const config of enterpriseConfigs) {
        const client = clientByCorp.get(config.corpId)!;
        const rootDepartmentIds = unique((payload.rootDepartmentIds?.length ? payload.rootDepartmentIds : config.rootDepartmentIds).map((item) => item.trim()).filter(Boolean));
        const employees = await client.listEmployees(rootDepartmentIds);
        employeeCount += employees.length;
        const rows = employees.map((employee) => ({
          corp_id: config.corpId, dingtalk_user_id: employee.dingtalkUserId, union_id: employee.unionId,
          display_name: employee.displayName, mobile_masked: employee.mobileMasked, job_number: employee.jobNumber,
          department_ids: employee.departmentIds, is_active: employee.isActive, last_synced_at: now,
        }));
        const enterpriseSave = await adminClient.from('dingtalk_enterprises').upsert({ corp_id: config.corpId, display_name: config.displayName, is_active: true, last_directory_synced_at: now });
        if (enterpriseSave.error) throw new Error(enterpriseSave.error.message);
        const { error } = rows.length ? await adminClient.from('dingtalk_employee_directory').upsert(rows, { onConflict: 'corp_id,dingtalk_user_id' }) : { error: null };
        if (error) throw new Error(error.message);
        const activeUserIds = new Set(rows.map((row) => row.dingtalk_user_id));
        const { data: existing, error: existingError } = await adminClient.from('dingtalk_employee_directory').select('id,dingtalk_user_id').eq('corp_id', config.corpId).eq('is_active', true);
        if (existingError) throw new Error(existingError.message);
        const missingDirectoryIds = (existing ?? []).filter((item) => !activeUserIds.has(item.dingtalk_user_id)).map((item) => item.id);
        for (const ids of chunk(missingDirectoryIds, 100)) {
          const { error: directoryError } = await adminClient.from('dingtalk_employee_directory').update({ is_active: false, last_synced_at: now }).in('id', ids);
          if (directoryError) throw new Error(directoryError.message);
          const { error: bindingError } = await adminClient.from('dingtalk_employee_bindings').update({ binding_status: 'error', error_message: '钉钉通讯录中已找不到该员工，请管理员确认或重新绑定。', last_verified_at: now }).eq('binding_status', 'active').in('directory_user_id', ids);
          if (bindingError) throw new Error(bindingError.message);
        }
      }
      await adminClient.from('attendance_sync_jobs').update({ status: 'succeeded', success_count: employeeCount, inserted_count: employeeCount, finished_at: now }).eq('id', job.id);
      return json({ jobId: job.id, status: 'succeeded', employeeCount, enterpriseCount: enterpriseConfigs.length, message: `已更新 ${enterpriseConfigs.length} 个企业的 ${employeeCount} 名钉钉员工。` });
    } catch (error) {
      await adminClient.from('attendance_sync_jobs').update({ status: 'failed', failure_count: 1, error_summary: publicError(error), finished_at: new Date().toISOString() }).eq('id', job.id);
      return json({ jobId: job.id, error: publicError(error) }, 502);
    }
  }

  let startDate: string;
  let endDate: string;
  let syncType: 'current_month' | 'month' | 'date_range' | 'employee' | 'history_month';
  const triggerType: 'manual' | 'scheduled' | 'retry' = isScheduled ? 'scheduled' : payload.action === 'retry-job' ? 'retry' : 'manual';
  let requestedStoreId: string | null = null;
  let requestedProfileId: string | null = null;
  const today = datePart(new Date(), timezone);

  if (payload.action === 'retry-job') {
    if (!uuidPattern.test(payload.jobId)) return json({ error: '同步任务编号无效。' }, 400);
    const { data: previous, error } = await adminClient.from('attendance_sync_jobs').select('*').eq('id', payload.jobId).single();
    if (error || !previous || (previous.store_id && !allowedStoreIds.includes(previous.store_id))) return json({ error: '找不到允许重试的同步任务。' }, 404);
    if (previous.sync_type === 'directory') return json({ error: '通讯录任务请使用“更新钉钉员工通讯录”重新执行。' }, 400);
    if (!previous.range_start || !previous.range_end) return json({ error: '该同步任务缺少可重试的日期范围。' }, 400);
    startDate = previous.range_start; endDate = previous.range_end; requestedStoreId = previous.store_id; requestedProfileId = previous.profile_id; syncType = previous.sync_type === 'employee' ? 'employee' : 'date_range';
  } else if (payload.action === 'scheduled-sync') {
    startDate = scheduledAttendanceStart(today);
    endDate = today;
    syncType = 'current_month';
  } else if (payload.action === 'sync') {
    if (payload.storeId && (!uuidPattern.test(payload.storeId) || !allowedStoreIds.includes(payload.storeId))) return json({ error: '当前管理员无权同步该门店。' }, 403);
    if (payload.profileId && !uuidPattern.test(payload.profileId)) return json({ error: '员工编号无效。' }, 400);
    if (payload.profileIds && (!Array.isArray(payload.profileIds) || payload.profileIds.length > 100 || payload.profileIds.some((id) => typeof id !== 'string' || !uuidPattern.test(id)))) return json({ error: '员工范围无效。' }, 400);
    if (payload.profileId && payload.profileIds) return json({ error: '请只指定一种员工范围。' }, 400);
    requestedStoreId = payload.storeId ?? null; requestedProfileId = payload.profileId ?? null;
    const month = payload.month ?? today.slice(0, 7);
    if (!monthPattern.test(month)) return json({ error: '月份格式应为 YYYY-MM。' }, 400);
    startDate = `${month}-01`; endDate = month === today.slice(0, 7) ? today : monthEnd(month);
    syncType = requestedProfileId ? 'employee' : month === today.slice(0, 7) ? 'current_month' : 'month';
  } else {
    return json({ error: '未知考勤操作。' }, 400);
  }

  if (payload.action === 'sync') {
    let runningQuery = adminClient.from('attendance_sync_jobs').select('id')
      .eq('range_start', startDate).eq('range_end', endDate).eq('status', 'running')
      .gte('created_at', new Date(Date.now() - 30_000).toISOString()).limit(1);
    if (requestedStoreId) runningQuery = runningQuery.eq('store_id', requestedStoreId);
    if (requestedProfileId) runningQuery = runningQuery.eq('profile_id', requestedProfileId);
    const running = await runningQuery.maybeSingle();
    if (!running.error && running.data) return json({ error: '同步正在进行，请至少等待 30 秒后再试。' }, 429);
  }

  // A terminated isolate cannot finalize its job. Make stale attempts visible.
  await adminClient.from('attendance_sync_jobs').update({ status: 'failed', error_summary: '同步执行超时，已保存的记录保留，未完成日期将在下次补齐。', finished_at: new Date().toISOString() })
    .eq('status', 'running').lt('started_at', new Date(Date.now() - 10 * 60_000).toISOString());
  let bindingsQuery = adminClient.from('dingtalk_employee_bindings').select('profile_id,corp_id,dingtalk_user_id,store_id').eq('binding_status', 'active');
  if (requestedProfileId) bindingsQuery = bindingsQuery.eq('profile_id', requestedProfileId);
  if (payload.action === 'sync' && payload.profileIds) {
    if (payload.profileIds.length === 0) return json({ error: '员工范围不能为空。' }, 400);
    bindingsQuery = bindingsQuery.in('profile_id', unique(payload.profileIds));
  }
  const { data: bindingRows, error: bindingError } = await bindingsQuery;
  if (bindingError) return json({ error: '无法读取员工绑定。' }, 500);
  const { data: assignmentPeriods, error: assignmentError } = await adminClient.from('profile_store_assignment_periods').select('profile_id,store_id,effective_from,effective_to');
  if (assignmentError) return json({ error: '无法读取员工门店关联日期。' }, 500);
  const profileIds = (bindingRows ?? []).map((item) => item.profile_id);
  const { data: profiles, error: profilesError } = profileIds.length
    ? await adminClient.from('profiles').select('id,store_id,is_active,deleted_at').in('id', profileIds)
    : { data: [], error: null };
  if (profilesError) return json({ error: '无法读取员工门店信息。' }, 500);
  const profileMap = new Map((profiles ?? []).map((profile) => [profile.id, profile]));
  const bindings: AttendanceBindingInput[] = (bindingRows ?? []).flatMap((binding) => {
    const profile = profileMap.get(binding.profile_id);
    if (!profile?.is_active || profile.deleted_at) return [];
    if (!(assignmentPeriods ?? []).some((period) => period.profile_id === binding.profile_id && period.store_id === binding.store_id && period.effective_from <= endDate && (!period.effective_to || period.effective_to > startDate))) return [];
    if (!isScheduled && (!allowedStoreIds.includes(binding.store_id) || (requestedStoreId && binding.store_id !== requestedStoreId))) return [];
    if (isScheduled && requestedStoreId && binding.store_id !== requestedStoreId) return [];
    return [{ corpId: binding.corp_id, dingtalkUserId: binding.dingtalk_user_id, profileId: binding.profile_id, storeId: binding.store_id }];
  });

  const scopeKeys = unique(bindings.map((binding) => `${binding.corpId}|${binding.storeId}`));
  const { data: stateRows, error: stateError } = scopeKeys.length
    ? await adminClient.from('attendance_sync_day_states').select('corp_id,store_id,sync_date,last_synced_at').gte('sync_date', startDate).lte('sync_date', endDate)
    : { data: [], error: null };
  if (stateError) return json({ error: '无法读取考勤增量同步状态。' }, 500);
  const { data: abnormalRows, error: abnormalError } = scopeKeys.length
    ? await adminClient.from('attendance_daily_records').select('corp_id,store_id,attendance_date,last_synced_at')
      .gte('attendance_date', startDate).lte('attendance_date', endDate).lt('attendance_date', today)
      .or('missing_punch.neq.none,daily_status.in.(missing,abnormal)')
    : { data: [], error: null };
  if (abnormalError) return json({ error: '无法读取需要复查的历史缺卡和异常记录。' }, 500);
  const { data: coverageRows, error: coverageError } = bindings.length
    ? await adminClient.from('attendance_sync_binding_days').select('profile_id,corp_id,store_id,attendance_date')
      .in('profile_id', unique(bindings.map((binding) => binding.profileId)))
      .gte('attendance_date', startDate).lte('attendance_date', endDate)
    : { data: [], error: null };
  if (coverageError) return json({ error: '无法检查新绑定员工的历史考勤覆盖范围。' }, 500);
  // Manual requests replay the month, including days previously considered
  // final. Scheduled requests remain incremental to conserve API quota.
  const forceRequestedRange = shouldForceRequestedRange(payload.action, requestedProfileId);
  const todayStart = new Date(`${today}T00:00:00+08:00`).getTime();
  const datesByScope = new Map<string, string[]>();
  for (const scopeKey of scopeKeys) {
    const [corpId, storeId] = scopeKey.split('|');
    const states = (stateRows ?? []).filter((state) => state.corp_id === corpId && state.store_id === storeId)
      .map((state) => ({ syncDate: state.sync_date, lastSyncedAt: state.last_synced_at }));
    const stateByDate = new Map(states.map((state) => [state.syncDate, state.lastSyncedAt]));
    const recheckDates = unique((abnormalRows ?? [])
      .filter((row) => row.corp_id === corpId && row.store_id === storeId)
      .map((row) => row.attendance_date))
      .filter((date) => !isScheduled || new Date(stateByDate.get(date) ?? 0).getTime() < todayStart);
    const scopedProfileIds = bindings.filter((binding) => binding.corpId === corpId && binding.storeId === storeId).map((binding) => binding.profileId);
    const uncoveredDates = selectUncoveredBindingDates(startDate, endDate, scopedProfileIds, (coverageRows ?? [])
      .filter((row) => row.corp_id === corpId && row.store_id === storeId)
      .map((row) => ({ attendanceDate: row.attendance_date, profileId: row.profile_id })));
    const incrementalDates = selectIncrementalDates(startDate, endDate, today, states, recheckDates);
    const requested = (forceRequestedRange ? eachDate(startDate, endDate) : unique([...incrementalDates, ...uncoveredDates]).sort()).filter((date) => (assignmentPeriods ?? []).some((period) => scopedProfileIds.includes(period.profile_id) && period.store_id === storeId && period.effective_from <= date && (!period.effective_to || period.effective_to > date)));
    datesByScope.set(scopeKey, isScheduled ? limitScheduledDates(requested, today) : requested);
  }
  const datesByCorp = new Map<string, string[]>();
  for (const binding of bindings) {
    const dates = datesByScope.get(`${binding.corpId}|${binding.storeId}`) ?? [];
    datesByCorp.set(binding.corpId, unique([...(datesByCorp.get(binding.corpId) ?? []), ...dates]).sort());
  }
  const syncDates = unique([...datesByCorp.values()].flat()).sort();
  if (bindings.length > 0 && syncDates.length === 0) {
    return json({ cached: true, status: 'succeeded', message: '所选范围已经完成增量同步，本次没有调用钉钉接口。' });
  }

  const createdJob = await adminClient.from('attendance_sync_jobs').insert({
      corp_id: jobCorpId, sync_type: syncType, scope_type: requestedProfileId ? 'employee' : requestedStoreId ? 'store' : 'organization',
      month_start: `${startDate.slice(0, 7)}-01`, range_start: startDate, range_end: endDate,
      store_id: requestedStoreId, profile_id: requestedProfileId, trigger_type: triggerType, initiated_by: actorId,
      status: 'running', started_at: new Date().toISOString(), progress_cursor: { totalEmployees: bindings.length, completedEmployees: 0, syncDates },
    }).select('id').single();
  const job = createdJob.data;
  if (createdJob.error || !job) return json({ error: '无法创建考勤同步任务。' }, 500);
  if (actorId) await adminClient.from('attendance_audit_logs').insert({ actor_id: actorId, action: triggerType === 'retry' ? 'sync_retried' : 'sync_requested', entity_type: 'sync_job', entity_id: job.id, store_id: requestedStoreId, metadata: { startDate, endDate, employeeCount: bindings.length } });

  let successCount = 0; let failureCount = 0; let insertedCount = 0; let updatedCount = 0; let skippedCount = 0;
  const bundlesByCorp = new Map<string, { punches: Record<string, unknown>[]; results: Record<string, unknown>[]; schedules: Record<string, unknown>[] }>();
  try {
    for (const corpId of unique(bindings.map((binding) => binding.corpId))) {
      const client = clientByCorp.get(corpId);
      if (!client) throw new Error(`DingTalk enterprise ${corpId} is not configured`);
      const corpBindings = bindings.filter((binding) => binding.corpId === corpId);
      const corpDates = datesByCorp.get(corpId) ?? [];
      if (!corpDates.length) continue;
      await client.getAccessToken();
      const [bundle, schedules] = await Promise.all([
        client.getAttendanceBundleForDates(unique(corpBindings.map((binding) => binding.dingtalkUserId)), corpDates),
        client.listSchedulesForDates(corpDates),
      ]);
      bundle.schedules = schedules;
      bundlesByCorp.set(corpId, bundle);
    }
  } catch (error) {
    const message = publicError(error);
    await adminClient.from('attendance_sync_jobs').update({ status: 'failed', failure_count: bindings.length, error_summary: message, finished_at: new Date().toISOString() }).eq('id', job.id);
    return json({ jobId: job.id, status: 'failed', successCount: 0, failureCount: bindings.length, insertedCount: 0, updatedCount: 0, skippedCount: 0, message }, 502);
  }
  const failedScopes = new Set<string>();
  for (const binding of bindings) {
    try {
      const client = clientByCorp.get(binding.corpId);
      const config = configByCorp.get(binding.corpId);
      if (!client || !config) throw new Error(`DingTalk enterprise ${binding.corpId} is not configured`);
      const bundle = bundlesByCorp.get(binding.corpId);
      const bindingDates = (datesByScope.get(`${binding.corpId}|${binding.storeId}`) ?? []).filter((date) => (assignmentPeriods ?? []).some((period) => period.profile_id === binding.profileId && period.store_id === binding.storeId && period.effective_from <= date && (!period.effective_to || period.effective_to > date)));
      if (!bindingDates.length) { skippedCount += 1; successCount += 1; continue; }
      if (!bundle) throw new Error(`DingTalk attendance bundle ${binding.corpId} is unavailable`);
      const requestedDateSet = new Set(bindingDates);
      const days = normalizeAttendanceBundle(binding, bundle).filter((day) => requestedDateSet.has(day.attendanceDate));
      const normalizedDates = new Set(days.map((day) => day.attendanceDate));
      const { data: persistedDays, error: persistedDaysError } = await adminClient.from('attendance_daily_records')
        .select('id,attendance_date,enterprise_timezone,planned_on_at,planned_off_at')
        .eq('corp_id', binding.corpId)
        .eq('profile_id', binding.profileId)
        .in('attendance_date', bindingDates);
      if (persistedDaysError) throw new Error(persistedDaysError.message);
      const staleDailyIds = (persistedDays ?? []).filter((item) => {
        if (normalizedDates.has(item.attendance_date)) return false;
        const recordTimezone = item.enterprise_timezone || config.timezone;
        const plannedDates = [item.planned_on_at, item.planned_off_at]
          .filter(Boolean)
          .map((value) => datePart(new Date(value), recordTimezone));
        return plannedDates.length > 0 && plannedDates.every((plannedDate) => plannedDate !== item.attendance_date);
      }).map((item) => item.id);
      for (const ids of chunk(staleDailyIds, 100)) {
        const { error: staleDeleteError } = await adminClient.from('attendance_daily_records').delete().in('id', ids);
        if (staleDeleteError) throw new Error(staleDeleteError.message);
      }
      if (!days.length) skippedCount += 1;
      const syncedAt = new Date().toISOString();
      for (const batch of chunk(days, 25)) {
        const rows = batch.map((day) => ({
          corp_id: day.corpId, profile_id: day.profileId, store_id: day.storeId, attendance_date: day.attendanceDate,
          enterprise_timezone: config.timezone, shift_id: day.shiftId, shift_name: day.shiftName, planned_on_at: day.plannedOnAt,
          planned_off_at: day.plannedOffAt, actual_on_at: day.actualOnAt, actual_off_at: day.actualOffAt,
          on_duty_result: day.onDutyResult, off_duty_result: day.offDutyResult, daily_status: day.dailyStatus,
          is_attended: day.isAttended, late_minutes: day.lateMinutes, early_minutes: day.earlyMinutes,
          missing_punch: day.missingPunch, exception_note: day.exceptionNote, dingtalk_result_ids: day.dingtalkResultIds,
          source_updated_at: day.sourceUpdatedAt, last_synced_at: new Date().toISOString(),

        }));
        const { data: savedDays, error: dailyError } = await adminClient.from('attendance_daily_records').upsert(rows, { onConflict: 'corp_id,profile_id,attendance_date' }).select('id,attendance_date');
        if (dailyError || !savedDays) throw new Error(dailyError?.message ?? 'daily attendance upsert failed');
        const idByDate = new Map(savedDays.map((row) => [row.attendance_date, row.id]));
        const punches = batch.flatMap((day) => day.punches.map((punch) => ({
          daily_record_id: idByDate.get(day.attendanceDate)!, corp_id: punch.corpId, profile_id: punch.profileId, store_id: punch.storeId,
          dingtalk_record_id: punch.dingtalkRecordId, punch_time: punch.punchTime, check_type: punch.checkType,
          source_type: punch.sourceType, time_result: punch.timeResult, location_result: punch.locationResult,
          location_name: punch.locationName, is_approved_correction: punch.isApprovedCorrection, last_synced_at: syncedAt,
        })));
        for (const punchRows of chunk([...new Map(punches.map((row) => [row.dingtalk_record_id, row])).values()], 100)) {
          const { error } = await adminClient.from('attendance_punch_records').upsert(punchRows, { onConflict: 'corp_id,dingtalk_record_id' });
          if (error) throw new Error(error.message);
        }
        const existingDates = new Set((persistedDays ?? []).map((row) => row.attendance_date));
        updatedCount += batch.filter((day) => existingDates.has(day.attendanceDate)).length;
        insertedCount += batch.filter((day) => !existingDates.has(day.attendanceDate)).length;
      }
      const { error: coverageSaveError } = await adminClient.from('attendance_sync_binding_days').upsert(bindingDates.map((date) => ({ corp_id: binding.corpId, store_id: binding.storeId, profile_id: binding.profileId, attendance_date: date, last_synced_at: syncedAt })), { onConflict: 'corp_id,profile_id,store_id,attendance_date' });
      if (coverageSaveError) throw new Error(coverageSaveError.message);
      successCount += 1;
    } catch (error) {
      failureCount += 1;
      failedScopes.add(`${binding.corpId}|${binding.storeId}`);
      const retryable = error instanceof DingTalkApiError ? error.retryable : true;
      await adminClient.from('attendance_sync_failures').insert({
        sync_job_id: job.id, profile_id: binding.profileId, dingtalk_user_id: binding.dingtalkUserId,
        stage: error instanceof DingTalkApiError ? 'result' : 'persist', attempt_count: 1,
        error_code: error instanceof DingTalkApiError ? error.code : 'SYNC_EMPLOYEE_FAILED', error_message: publicError(error), retryable,
      });
    }
    await adminClient.from('attendance_sync_jobs').update({ progress_cursor: { totalEmployees: bindings.length, completedEmployees: successCount + failureCount, currentProfileId: binding.profileId }, success_count: successCount, failure_count: failureCount, inserted_count: insertedCount, updated_count: updatedCount, skipped_count: skippedCount }).eq('id', job.id);
  }

  const completedAt = new Date().toISOString();
  const completedDayStates = [...datesByScope.entries()].flatMap(([scopeKey, dates]) => {
    if (failedScopes.has(scopeKey)) return [];
    const [corpId, storeId] = scopeKey.split('|');
    return dates.map((syncDate) => ({ corp_id: corpId, store_id: storeId, sync_date: syncDate, last_sync_job_id: job.id, last_synced_at: completedAt }));
  });
  for (const rows of chunk(completedDayStates, 100)) {
    const { error } = await adminClient.from('attendance_sync_day_states').upsert(rows, { onConflict: 'corp_id,store_id,sync_date' });
    if (error) {
      await adminClient.from('attendance_sync_jobs').update({ status: 'partial', error_summary: '考勤数据已保存，但增量同步标记未完整写入。', finished_at: completedAt }).eq('id', job.id);
      return json({ jobId: job.id, status: 'partial', successCount, failureCount: failureCount + 1, insertedCount, updatedCount, skippedCount, message: '考勤数据已保存，但增量同步标记未完整写入。' });
    }
  }

  const { status, message } = summarizeAttendanceSync(bindings.length, successCount, failureCount);
  await adminClient.from('attendance_sync_jobs').update({ status, success_count: successCount, failure_count: failureCount, inserted_count: insertedCount, updated_count: updatedCount, skipped_count: skippedCount, error_summary: failureCount ? message : null, finished_at: new Date().toISOString(), progress_cursor: { totalEmployees: bindings.length, completedEmployees: bindings.length } }).eq('id', job.id);
  return json({ jobId: job.id, status, successCount, failureCount, insertedCount, updatedCount, skippedCount, message }, status === 'failed' && bindings.length > 0 ? 502 : 200);
});
