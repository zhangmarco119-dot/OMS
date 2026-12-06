export interface DingTalkShiftDefinition {
  classId: string;
  className: string;
  timeRange: string | null;
}

export interface DingTalkGroupSummary {
  classes: DingTalkShiftDefinition[];
  groupId: string;
  groupName: string;
  type: string;
}

export interface ScheduleGroupMemberInput {
  corpId: string;
  dingtalkUserId: string;
  employeeName: string;
  groupId: string;
  groupName: string;
  inGroup: boolean;
  profileId: string | null;
  storeId: string;
}

export interface NormalizedScheduleEntry {
  corpId: string;
  dingtalkUserId: string;
  employeeName: string;
  groupId: string;
  groupName: string;
  isRest: boolean;
  profileId: string | null;
  scheduleDate: string;
  shiftId: string | null;
  shiftName: string;
  storeId: string;
  syncedAt: string;
}

const asRecord = (value: unknown): Record<string, unknown> => (
  value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {}
);

const text = (value: unknown) => (
  typeof value === 'string' ? value.trim() : value === undefined || value === null ? '' : String(value).trim()
);

const read = (row: Record<string, unknown>, keys: string[]) => {
  for (const key of keys) {
    if (row[key] !== undefined && row[key] !== null) return row[key];
  }
  return undefined;
};

const extractClock = (value: unknown) => {
  const raw = text(value);
  const match = raw.match(/(\d{2}:\d{2})/);
  return match ? match[1] : null;
};

const isRestFlag = (value: unknown) => (
  value === true || value === 1 || ['Y', 'TRUE', '1', 'REST', '休息', '休'].includes(text(value).toUpperCase())
);

// In DingTalk /topapi/attendance/listschedule, a scheduled rest ("休") day is returned
// as a plan row containing only { group_id, plan_id, userid } with no class_id,
// check_type, or plan_check_time (whereas unscheduled employees have no row at all).
const isRestScheduleRow = (row: Record<string, unknown>) => {
  if (isRestFlag(read(row, ['is_rest', 'isRest']))) return true;
  const hasClass = Boolean(text(read(row, ['class_id', 'classId', 'shiftId', 'class_name', 'className', 'shiftName'])));
  const hasCheckType = Boolean(text(read(row, ['check_type', 'checkType'])));
  const hasPlanCheckTime = Boolean(text(read(row, ['plan_check_time', 'planCheckTime'])));
  return !hasClass && !hasCheckType && !hasPlanCheckTime;
};

export const parseShiftDefinitions = (rawClasses: unknown): DingTalkShiftDefinition[] => {
  if (!Array.isArray(rawClasses)) return [];
  const results: DingTalkShiftDefinition[] = [];
  for (const item of rawClasses) {
    const row = asRecord(item);
    const classId = text(read(row, ['class_id', 'classId', 'id']));
    const className = text(read(row, ['class_name', 'className', 'name']));
    if (!classId || !className) continue;
    let onTime: string | null = null;
    let offTime: string | null = null;
    const sections = Array.isArray(row.sections) ? row.sections : [];
    for (const section of sections) {
      const times = Array.isArray(asRecord(section).times) ? asRecord(section).times as unknown[] : [];
      for (const timeEntry of times) {
        const t = asRecord(timeEntry);
        const type = text(read(t, ['check_type', 'checkType'])).toLowerCase();
        const clock = extractClock(read(t, ['check_time', 'checkTime']));
        if (type === 'onduty' && !onTime && clock) onTime = clock;
        if (type === 'offduty' && clock) offTime = clock;
      }
    }
    results.push({
      classId,
      className,
      timeRange: onTime && offTime ? `${onTime}-${offTime}` : null,
    });
  }
  return results;
};

export const buildShiftNameMap = (
  groups: DingTalkGroupSummary[],
  extraClasses: DingTalkShiftDefinition[] = [],
  cachedShifts: Array<{ shiftId: string; shiftName: string }> = [],
) => {
  const map = new Map<string, string>();
  for (const cached of cachedShifts) {
    if (cached.shiftId && cached.shiftName) map.set(cached.shiftId, cached.shiftName);
  }
  for (const group of groups) {
    for (const shift of group.classes) {
      if (shift.classId && shift.className) map.set(shift.classId, shift.className);
    }
  }
  for (const shift of extraClasses) {
    if (shift.classId && shift.className) map.set(shift.classId, shift.className);
  }
  return map;
};

export const extractObservedUserGroups = (rawSchedules: Record<string, unknown>[]) => {
  const observed = new Map<string, string>();
  for (const item of rawSchedules) {
    const row = asRecord(item);
    const userId = text(read(row, ['userid', 'userId', 'user_id']));
    const groupId = text(read(row, ['group_id', 'groupId']));
    if (userId && groupId && !observed.has(userId)) {
      observed.set(userId, groupId);
    }
  }
  return observed;
};

export const findMissingShiftIds = (
  rawSchedules: Record<string, unknown>[],
  knownShiftMap: Map<string, string>,
) => {
  const missing = new Set<string>();
  for (const item of rawSchedules) {
    const row = asRecord(item);
    if (isRestFlag(read(row, ['is_rest', 'isRest']))) continue;
    const directName = text(read(row, ['class_name', 'className', 'shiftName']));
    if (directName) continue;
    const shiftId = text(read(row, ['class_id', 'classId', 'shiftId']));
    if (shiftId && !knownShiftMap.has(shiftId)) {
      missing.add(shiftId);
    }
  }
  return [...missing];
};

export const buildScheduleBoardEntries = (input: {
  corpId: string;
  dates: string[];
  members: ScheduleGroupMemberInput[];
  rawSchedules: Record<string, unknown>[];
  shiftNameById: Map<string, string>;
  storeId: string;
  syncedAt: string;
}) => {
  const activeMembers = input.members.filter((member) => member.inGroup && member.groupId);
  const memberByUserId = new Map(activeMembers.map((member) => [member.dingtalkUserId, member]));
  const membersByGroup = new Map<string, ScheduleGroupMemberInput[]>();
  for (const member of activeMembers) {
    const list = membersByGroup.get(member.groupId) ?? [];
    list.push(member);
    membersByGroup.set(member.groupId, list);
  }

  const entries: NormalizedScheduleEntry[] = [];
  const scheduledDates: string[] = [];
  const unscheduledDates: string[] = [];

  for (const date of [...new Set(input.dates)].sort()) {
    const dayRows = input.rawSchedules.map(asRecord).filter((row) => {
      const workDate = text(read(row, ['workDate', 'work_date'])).slice(0, 10);
      if (workDate) return workDate === date;
      const plan = text(read(row, ['plan_check_time', 'planCheckTime'])).slice(0, 10);
      return plan === date;
    });

    // Group matched schedules by attendance groupId -> userId -> rows
    const rowsByGroupAndUser = new Map<string, Map<string, Record<string, unknown>[]>>();
    for (const row of dayRows) {
      const userId = text(read(row, ['userid', 'userId', 'user_id']));
      const member = memberByUserId.get(userId);
      if (!member) continue;
      const rowGroupId = text(read(row, ['group_id', 'groupId']));
      if (rowGroupId && rowGroupId !== member.groupId) continue;
      const groupMap = rowsByGroupAndUser.get(member.groupId) ?? new Map<string, Record<string, unknown>[]>();
      const userRows = groupMap.get(userId) ?? [];
      userRows.push(row);
      groupMap.set(userId, userRows);
      rowsByGroupAndUser.set(member.groupId, groupMap);
    }

    if (rowsByGroupAndUser.size === 0) {
      unscheduledDates.push(date);
      continue;
    }

    scheduledDates.push(date);

    for (const [groupId, userRowsMap] of rowsByGroupAndUser.entries()) {
      const groupMembers = membersByGroup.get(groupId) ?? [];
      for (const member of groupMembers) {
        const userRows = userRowsMap.get(member.dingtalkUserId) ?? [];
        if (userRows.length === 0) {
          // Do not fabricate rest rows for employees who were not scheduled on this date.
          continue;
        }

        const explicitRest = userRows.every((row) => isRestScheduleRow(row));
        const firstClassRow = userRows.find((row) => text(read(row, ['class_id', 'classId', 'shiftId']))) ?? userRows[0];
        const shiftId = text(read(firstClassRow, ['class_id', 'classId', 'shiftId'])) || null;
        const directName = text(read(firstClassRow, ['class_name', 'className', 'shiftName']));

        let shiftName = directName || (shiftId ? input.shiftNameById.get(shiftId) ?? '' : '');
        if (!shiftName && !explicitRest) {
          const onRow = userRows.find((row) => text(read(row, ['check_type', 'checkType'])).toLowerCase() === 'onduty');
          const offRow = userRows.find((row) => text(read(row, ['check_type', 'checkType'])).toLowerCase() === 'offduty');
          const onClock = extractClock(read(onRow ?? {}, ['plan_check_time', 'planCheckTime']));
          const offClock = extractClock(read(offRow ?? {}, ['plan_check_time', 'planCheckTime']));
          shiftName = onClock && offClock ? `${onClock}-${offClock}` : '';
        }

        const isRest = explicitRest || shiftName === '休息' || shiftName === '休';
        if (!isRest && !shiftName) {
          continue;
        }
        entries.push({
          corpId: input.corpId,
          dingtalkUserId: member.dingtalkUserId,
          employeeName: member.employeeName,
          groupId: member.groupId,
          groupName: member.groupName,
          isRest,
          profileId: member.profileId,
          scheduleDate: date,
          shiftId: isRest ? null : shiftId,
          shiftName: isRest ? '休息' : shiftName,
          storeId: input.storeId,
          syncedAt: input.syncedAt,
        });
      }
    }
  }

  return { entries, scheduledDates, unscheduledDates };
};
