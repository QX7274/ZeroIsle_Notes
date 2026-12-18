/**
 * AUD-D-006：本地设置到服务端 notification_preferences schema 的映射。
 */
const {
  toRemoteNotificationPreferences,
} = require('../notificationPreferences');

describe('toRemoteNotificationPreferences', () => {
  test('默认开启时推送与邮件均启用', () => {
    const remote = toRemoteNotificationPreferences({});

    expect(remote).toEqual({
      reminders: {
        push: true,
        email: true,
        quiet_hours: { enabled: false, start: null, end: null },
      },
    });
  });

  test('总开关关闭时推送与邮件一并关闭', () => {
    const remote = toRemoteNotificationPreferences({
      notificationEnabled: false,
      notifications: false,
    });

    expect(remote.reminders.push).toBe(false);
    expect(remote.reminders.email).toBe(false);
  });

  test('提醒开关/渠道开关独立生效', () => {
    expect(
      toRemoteNotificationPreferences({ reminderNotification: false }).reminders,
    ).toMatchObject({ push: false, email: false });

    expect(
      toRemoteNotificationPreferences({ pushNotificationEnabled: false }).reminders
        .push,
    ).toBe(false);

    expect(
      toRemoteNotificationPreferences({ emailNotificationEnabled: false }).reminders
        .email,
    ).toBe(false);
  });

  test('免打扰时段转换为 HH:MM', () => {
    const start = new Date();
    start.setHours(22, 5, 0, 0);
    const end = new Date();
    end.setHours(7, 30, 0, 0);

    const remote = toRemoteNotificationPreferences({
      notificationQuietHoursEnabled: true,
      notificationQuietHoursStart: start.toISOString(),
      notificationQuietHoursEnd: end.toISOString(),
    });

    expect(remote.reminders.quiet_hours).toEqual({
      enabled: true,
      start: '22:05',
      end: '07:30',
    });
  });
});
