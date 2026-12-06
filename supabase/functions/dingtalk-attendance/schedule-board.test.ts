import { describe, expect, it } from 'vitest';

import {
  buildScheduleBoardEntries,
  buildShiftNameMap,
  extractObservedUserGroups,
  findMissingShiftIds,
  parseShiftDefinitions,
} from './schedule-board';
import { DingTalkClient, resetDingTalkTokenCacheForTests } from './dingtalk-client';

describe('schedule-board normalization', () => {
  it('omits unscheduled employees while keeping explicit rest shifts and mapped shift names', () => {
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
        { corpId: 'corp-1', dingtalkUserId: 'u5', employeeName: '李荣珊', groupId: '1418356593', groupName: '五道口宝珠奶酪', inGroup: true, profileId: 'p5', storeId: 's1' },
        { corpId: 'corp-1', dingtalkUserId: 'u4', employeeName: '非考勤组人员', groupId: '', groupName: '', inGroup: false, profileId: null, storeId: 's1' },
      ],
      rawSchedules: [
        { check_type: 'OnDuty', class_id: 1458057262, group_id: 1418356593, plan_check_time: '2026-12-06 09:00:00', userid: 'u1', workDate: '2026-12-06' },
        { check_type: 'OffDuty', class_id: 1458057262, group_id: 1418356593, plan_check_time: '2026-12-06 19:00:00', userid: 'u1', workDate: '2026-12-06' },
        { check_type: 'OnDuty', class_id: 1455485758, group_id: 1418356593, plan_check_time: '2026-12-06 12:00:00', userid: 'u2', workDate: '2026-12-06' },
        // Real DingTalk listschedule rest row: only group_id + plan_id + userid (no class_id / check_type / plan_check_time)
        { group_id: 1418356593, plan_id: 1040424714287, userid: 'u3', workDate: '2026-12-06' },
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
    // Unscheduled member u5 (李荣珊) and out-of-group member u4 must not appear
    expect(result.entries.some((entry) => entry.employeeName === '李荣珊')).toBe(false);
    expect(result.entries.some((entry) => entry.employeeName === '非考勤组人员')).toBe(false);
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

  it('reuses cached shifts and detects only truly unknown class_ids and observed user groups', () => {
    const shiftMap = buildShiftNameMap([], [], [{ shiftId: '101', shiftName: 'A' }]);
    const rawSchedules = [
      { class_id: 101, group_id: 88, userid: 'u1' },
      { class_id: 202, group_id: 88, userid: 'u2' },
      { class_id: 303, class_name: '晚班', group_id: 88, userid: 'u3' },
    ];
    expect(findMissingShiftIds(rawSchedules, shiftMap)).toEqual(['202']);
    expect(extractObservedUserGroups(rawSchedules)).toEqual(new Map([['u1', '88'], ['u2', '88'], ['u3', '88']]));
  });

  it('stops querying future dates after 2 consecutive empty future days to minimize API calls', async () => {
    resetDingTalkTokenCacheForTests();
    const requestedDates: string[] = [];
    const client = new DingTalkClient({ appKey: 'k', appSecret: 's', corpId: 'c' }, {
      fetchImpl: async (input, init) => {
        const url = String(input);
        if (url.includes('/oauth2/accessToken')) {
          return new Response(JSON.stringify({ accessToken: 'tok', expireIn: 7200 }));
        }
        const body = JSON.parse(String(init?.body ?? '{}')) as { workDate?: string };
        const day = (body.workDate ?? '').slice(0, 10);
        requestedDates.push(day);
        const schedules = day === '2026-12-06'
          ? [{ class_id: 101, group_id: 88, userid: 'u1' }]
          : [];
        return new Response(JSON.stringify({ errcode: 0, result: { has_more: false, schedules } }));
      },
    });

    const result = await client.listSchedulesForDatesEarlyStop(
      ['2026-12-06', '2026-12-07', '2026-12-08', '2026-12-09', '2026-12-10', '2026-12-11', '2026-12-12'],
      { maxConsecutiveEmptyFutureDays: 2, todayIso: '2026-12-06' },
    );

    expect(requestedDates).toEqual(['2026-12-06', '2026-12-07', '2026-12-08']);
    expect(result.stoppedEarly).toBe(true);
    expect(result.queriedDates).toEqual(['2026-12-06', '2026-12-07', '2026-12-08']);
    expect(result.schedules).toHaveLength(1);
  });
});
