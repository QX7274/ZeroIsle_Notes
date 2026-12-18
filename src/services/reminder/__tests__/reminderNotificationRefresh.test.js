/**
 * 回归 AUD-D-003：提醒写操作后的本地通知重排。
 * 这里只验证 refreshReminderNotification 的编排（先撤旧、按最新状态决定是否重排），
 * 具体系统通知调度由 PushNotification mock 隔离。
 */
jest.mock('react-native-push-notification', () => ({
  __esModule: true,
  default: {
    configure: jest.fn(),
    createChannel: jest.fn(),
    cancelLocalNotification: jest.fn(),
    localNotificationSchedule: jest.fn(),
  },
}));

jest.mock('../../api/reminderApi', () => ({ __esModule: true, default: {} }));
jest.mock('../../analytics/analyticsService', () => ({
  __esModule: true,
  default: { trackEvent: jest.fn(), trackError: jest.fn() },
}));
jest.mock('../../network/networkService', () => ({
  isNetworkConnected: jest.fn(async () => true),
  networkService: {},
}));
jest.mock('../reminderMongoDBService', () => ({
  __esModule: true,
  default: { getItem: jest.fn(), setItem: jest.fn() },
}));
jest.mock('../../database/realmService', () => ({
  __esModule: true,
  default: { createObjectId: jest.fn(() => 'generated-id') },
}));
jest.mock('../../../utils/permissions', () => ({
  checkNotificationPermission: jest.fn(async () => true),
  requestNotificationPermission: jest.fn(async () => true),
}));
jest.mock('../notificationPreferences', () => ({
  getReminderNotificationPolicy: jest.fn(() => ({
    schedule: true,
    silent: false,
    priority: 'medium',
  })),
}));

const notificationService = require('../reminderNotificationService').default;

describe('reminderNotificationService.refreshReminderNotification', () => {
  beforeEach(() => {
    jest
      .spyOn(notificationService, 'cancelReminderNotification')
      .mockResolvedValue(true);
    jest
      .spyOn(notificationService, 'scheduleReminderNotification')
      .mockResolvedValue('reminder_1');
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  test('生效中的提醒：先撤销旧通知，再按最新内容重排', async () => {
    const reminder = { id: 'r1', title: '改期后的提醒', due_date: '2026-12-10T09:00:00Z' };

    const ok = await notificationService.refreshReminderNotification(reminder);

    expect(ok).toBe(true);
    expect(notificationService.cancelReminderNotification).toHaveBeenCalledWith('r1');
    expect(notificationService.scheduleReminderNotification).toHaveBeenCalledWith(reminder);
    expect(
      notificationService.cancelReminderNotification.mock.invocationCallOrder[0],
    ).toBeLessThan(
      notificationService.scheduleReminderNotification.mock.invocationCallOrder[0],
    );
  });

  test('已完成/已禁用：只撤销旧通知，不再调度', async () => {
    const done = { id: 'r2', is_completed: true };
    const disabled = { id: 'r3', is_enabled: false };

    await notificationService.refreshReminderNotification(done);
    await notificationService.refreshReminderNotification(disabled);

    expect(notificationService.cancelReminderNotification).toHaveBeenCalledWith('r2');
    expect(notificationService.cancelReminderNotification).toHaveBeenCalledWith('r3');
    expect(notificationService.scheduleReminderNotification).not.toHaveBeenCalled();
  });

  test('缺少 id 时不操作', async () => {
    const ok = await notificationService.refreshReminderNotification({ title: '无 id' });

    expect(ok).toBe(false);
    expect(notificationService.cancelReminderNotification).not.toHaveBeenCalled();
  });

  test('调度失败不抛错（不影响业务写操作）', async () => {
    notificationService.scheduleReminderNotification.mockRejectedValueOnce(
      new Error('没有通知权限'),
    );

    await expect(
      notificationService.refreshReminderNotification({ id: 'r4' }),
    ).resolves.toBe(false);
  });
});
