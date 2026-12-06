import { describe, expect, it } from 'vitest';

import { buildScheduleBoardEntries, buildShiftNameMap, parseShiftDefinitions } from './schedule-board';

describe('schedule-board normalization', () => {
  it('maps class_id to DingTalk shift names and marks unscheduled in-group members as rest only on published days', () => {
    const classes = parseShiftDefinitions([
      {
        class_id: 1458057262,
        class_name: 'A',
        sections: [{ times: [{ check_type: 'OnDuty', check_time: '1970-01-01 09:00:00' }, { check_type: 'OffDuty', check_time: '1970-01-01 19:00:00' }] }],
      },
      {
        class_id: 1455485758,
        class_name: 'D',
        sections: [{ times: [{ check_type: 'OnDuty', check_time: '1970-01-01 12:00:00' }, { check_type: 'OffDuty', check_time: '1970-01-01 22:00:00' }] }],
      },
    ]);
    const shiftMap = buildShiftNameMap([{ classes, groupId: '1418356593', groupName: '五道口宝珠奶酪', type: 'TURN' }]);

    const result = buildScheduleBoardEntries({
      corpId: 'corp-1',
      dates: ['2026-12-06', '2026-12-07'],
      members: [
        { corpId: 'corp-1', dingtalkUserId: 'u1', employeeName: '魏泽安', groupId: '1418356593', groupName: '五道口宝珠奶酪', inGroup: true, profileId: 'p1', storeId: 's1' },
        { corpId: 'corp-1', dingtalkUserId: 'u2', employeeName: '谢中旭', groupId: '1418356593', groupName: '五道口宝珠奶酪', inGroup: true, profileId: 'p2', storeId: 's1' },
        { corpId: 'corp-1', dingtalkUserId: 'u3', employeeName: '李荣妹', groupId: '1418356593', groupName: '五道口宝珠奶酪', inGroup: true, profileId: 'p3', storeId: 's1' },
        { corpId: 'corp-1', dingtalkUserId: 'u4', employeeName: '非考勤组人员', groupId: '', groupName: '', inGroup: false, profileId: null, storeId: 's1' },
      ],
      rawSchedules: [
        { check_type: 'OnDuty', class_id: 1458057262, group_id: 1418356593, plan_check_time: '2026-12-06 09:00:00', userid: 'u1', workDate: '2026-12-06' },
        { check_type: 'OffDuty', class_id: 1458057262, group_id: 1418356593, plan_check_time: '2026-12-06 19:00:00', userid: 'u1', workDate: '2026-12-06' },
        { check_type: 'OnDuty', class_id: 1455485758, group_id: 1418356593, plan_check_time: '2026-12-06 12:00:00', userid: 'u2', workDate: '2026-12-06' },
        { check_type: 'OnDuty', class_id: 1455485758, group_id: 1418356593, plan_check_time: '2026-12-06 12:00:00', userid: 'u4', workDate: '2026-12-06' },
      ],
      shiftNameById: shiftMap,
      storeId: 's1',
      syncedAt: '2026-12-06T05:00:00Z',
    });

    expect(result.scheduledDates).toEqual(['2026-12-06']);
    expect(result.unscheduledDates).toEqual(['2026-12-07']);
    expect(result.entries).toEqual([
      expect.objectContaining({ employeeName: '魏泽安', isRest: false, scheduleDate: '2026-12-06', shiftName: 'A' }),
      expect.objectContaining({ employeeName: '谢中旭', isRest: false, scheduleDate: '2026-12-06', shiftName: 'D' }),
      expect.objectContaining({ employeeName: '李荣妹', isRest: true, scheduleDate: '2026-12-06', shiftName: '休息' }),
    ]);
  });

  it('falls back to planned check time range if class_id is absent from the shift map', () => {
    const result = buildScheduleBoardEntries({
      corpId: 'corp-1',
      dates: ['2026-12-08'],
      members: [
        { corpId: 'corp-1', dingtalkUserId: 'u1', employeeName: '李天欣', groupId: 'g1', groupName: '测试组', inGroup: true, profileId: 'p1', storeId: 's1' },
      ],
      rawSchedules: [
        { check_type: 'OnDuty', class_id: 99999, group_id: 'g1', plan_check_time: '2026-12-08 10:00:00', userid: 'u1', workDate: '2026-12-08' },
        { check_type: 'OffDuty', class_id: 99999, group_id: 'g1', plan_check_time: '2026-12-08 20:00:00', userid: 'u1', workDate: '2026-12-08' },
      ],
      shiftNameById: new Map(),
      storeId: 's1',
      syncedAt: '2026-12-06T05:00:00Z',
    });

    expect(result.entries[0]).toMatchObject({ employeeName: '李天欣', isRest: false, shiftName: '10:00-20:00' });
  });
});
