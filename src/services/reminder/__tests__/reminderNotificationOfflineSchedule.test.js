/**
 * AUD-D-004 / AUD-D-005 回归：
 * - 重复提醒必须把频率交给系统原生重复调度（daily/weekly/monthly）；
 * - 离线创建保存时记录完整通知 ID，供同步重放精确撤销，避免双份通知。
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
  default: { getItem: jest.fn(), setItem: jest.fn(), removeItem: jest.fn() },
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
  __esModule: true,
  default: {
    getReminderNotificationPolicy: jest.fn(() => ({
      schedule: true,
      silent: false,
      priority: 'medium',
    })),
  },
  getReminderNotificationPolicy: jest.fn(() => ({
    schedule: true,
    silent: false,
    priority: 'medium',
  })),
}));

const PushNotification = require('react-native-push-notification').default;
const reminderMongoDBService = require('../reminderMongoDBService').default;
const notificationService = require('../reminderNotificationService').default;

const futureReminder = (overrides = {}) => ({
  id: 'r-repeat',
  title: '重复提醒',
  is_enabled: true,
  due_date: new Date(Date.now() + 60 * 60 * 1000).toISOString(),
  ...overrides,
});

describe('reminderNotificationService.scheduleReminderNotification 重复频率', () => {
  beforeEach(() => {
    PushNotification.localNotificationSchedule.mockClear();
  });

  test.each([
    ['daily', 'day'],
    ['weekly', 'week'],
    ['monthly', 'month'],
  ])('%s 映射为系统 repeatType=%s', async (frequency, repeatType) => {
    await notificationService.scheduleReminderNotification(
      futureReminder({ frequency }),
    );

    expect(PushNotification.localNotificationSchedule).toHaveBeenCalledWith(
      expect.objectContaining({ repeatType, repeatTime: 1 }),
    );
  });

  test('once 不设置 repeatType', async () => {
    await notificationService.scheduleReminderNotification(
      futureReminder({ frequency: 'once' }),
    );

    const payload = PushNotification.localNotificationSchedule.mock.calls[0][0];
    expect(payload.repeatType).toBeUndefined();
  });

  test('yearly 不在两端原生支持范围，不设置 repeatType', async () => {
    await notificationService.scheduleReminderNotification(
      futureReminder({ frequency: 'yearly' }),
    );

    const payload = PushNotification.localNotificationSchedule.mock.calls[0][0];
    expect(payload.repeatType).toBeUndefined();
  });
});

describe('reminderNotificationService.saveOfflineReminder 通知 ID', () => {
  test('离线操作记录写入完整 notificationId，供同步时精确撤销', async () => {
    jest
      .spyOn(notificationService, 'refreshReminderNotification')
      .mockResolvedValue(true);
    reminderMongoDBService.getItem.mockResolvedValue([]);
    reminderMongoDBService.setItem.mockClear();

    const saved = await notificationService.saveOfflineReminder({
      title: '离线提醒',
      due_date: new Date(Date.now() + 60 * 60 * 1000).toISOString(),
    });

    expect(saved.notificationId).toBe(`reminder_${saved.id}`);

    const operationCall = reminderMongoDBService.setItem.mock.calls.find(
      ([key]) => key === 'offline_operations',
    );
    expect(operationCall).toBeTruthy();
    const operations = operationCall[1];
    expect(operations[operations.length - 1].data.notificationId).toBe(
      `reminder_${saved.id}`,
    );

    jest.restoreAllMocks();
  });
});
