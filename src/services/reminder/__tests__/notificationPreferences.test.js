import fs from 'fs';
import path from 'path';
import { resolveReminderNotificationPolicy } from '../notificationPreferences';

const at = (hour, minute = 0) => {
  const d = new Date('2026-12-04T00:00:00');
  d.setHours(hour, minute, 0, 0);
  return d;
};

const quiet = {
  notificationQuietHoursEnabled: true,
  notificationQuietHoursStart: '2026-12-04T22:00:00',
  notificationQuietHoursEnd: '2026-12-04T07:00:00',
};

describe('resolveReminderNotificationPolicy', () => {
  test('总开关或提醒开关关闭时不再安排', () => {
    expect(resolveReminderNotificationPolicy({ notificationEnabled: false }, at(9))).toEqual({
      schedule: false,
      silent: false,
      priority: 'medium',
      reason: 'notifications_disabled',
    });
    expect(resolveReminderNotificationPolicy({ reminderNotification: false }, at(9)).schedule).toBe(false);
  });

  test('静默时段内安排但不响铃', () => {
    const policy = resolveReminderNotificationPolicy(quiet, at(23, 30));
    expect(policy).toEqual({ schedule: true, silent: true, priority: 'medium', reason: 'quiet_hours' });
    expect(resolveReminderNotificationPolicy(quiet, at(6, 59)).silent).toBe(true);
  });

  test('静默时段外正常提醒，含跨度边界', () => {
    expect(resolveReminderNotificationPolicy(quiet, at(7, 0)).silent).toBe(false);
    expect(resolveReminderNotificationPolicy(quiet, at(12)).silent).toBe(false);
    expect(resolveReminderNotificationPolicy(quiet, at(22, 0)).silent).toBe(true);
  });

  test('通知优先级设置会被传递给调度层', () => {
    expect(resolveReminderNotificationPolicy({ notificationPriority: 'high' }, at(9)).priority).toBe('high');
    expect(resolveReminderNotificationPolicy({ notificationPriority: 'low' }, at(9)).priority).toBe('low');
  });

  test('未启用静默时段时即使时间是夜间也不静音', () => {
    const policy = resolveReminderNotificationPolicy(
      { notificationQuietHoursEnabled: false, notificationQuietHoursStart: '2026-12-04T22:00:00', notificationQuietHoursEnd: '2026-12-04T07:00:00' },
      at(23),
    );
    expect(policy.silent).toBe(false);
  });

  test('调度服务真正消费策略，而不是继续固定响铃', () => {
    const source = fs.readFileSync(
      path.join(__dirname, '../reminderNotificationService.js'),
      'utf8',
    );
    expect(source).toContain('getReminderNotificationPolicy(notificationTime)');
    expect(source).toContain('playSound: !policy.silent');
    expect(source).toContain('vibrate: !policy.silent');
    expect(source).toContain('systemPriority');
    expect(source).not.toContain("playSound: true,\n        soundName: 'default',\n        vibrate: true");
  });
});
