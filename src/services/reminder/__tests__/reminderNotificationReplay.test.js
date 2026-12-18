/**
 * 回归 AUD-D-003（离线重放段）：
 * 离线操作同步成功后，本地通知必须按操作类型重排——
 * create 调度新通知、update 先撤旧再按最新状态重排、delete 撤销通知。
 * 通知失败不应把已成功的业务同步判为失败。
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

jest.mock('../../api/reminderApi', () => ({
  __esModule: true,
  default: {
    createReminder: jest.fn(),
    updateReminder: jest.fn(),
    deleteReminder: jest.fn(),
    getAllReminders: jest.fn(),
  },
}));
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
  getReminderNotificationPolicy: jest.fn(() => ({
    schedule: true,
    silent: false,
    priority: 'medium',
  })),
}));

const reminderApi = require('../../api/reminderApi').default;
const reminderMongoDBService = require('../reminderMongoDBService').default;
const notificationService = require('../reminderNotificationService').default;

const operation = (type, data, timestamp) => ({ operation: type, data, timestamp });

describe('reminderNotificationService.syncOfflineReminders 通知重排', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    reminderApi.getAllReminders.mockResolvedValue({ success: true, data: [] });
    reminderMongoDBService.getItem.mockResolvedValue(null);
    jest
      .spyOn(notificationService, 'cancelReminderNotification')
      .mockResolvedValue(true);
    jest
      .spyOn(notificationService, 'cancelNotificationById')
      .mockResolvedValue(true);
    jest
      .spyOn(notificationService, 'scheduleReminderNotification')
      .mockResolvedValue('id');
    jest
      .spyOn(notificationService, 'refreshReminderNotification')
      .mockResolvedValue(true);
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  test('update 重放成功后按服务端最新数据重排通知', async () => {
    const updated = { id: 'r-update', title: '改过的提醒' };
    reminderApi.updateReminder.mockResolvedValue({ success: true, data: updated });
    reminderMongoDBService.getItem.mockImplementation(async key =>
      key === 'offline_operations'
        ? [operation('update', { id: 'r-update', title: '旧标题' }, '2026-12-05T01:00:00Z')]
        : null,
    );

    const result = await notificationService.syncOfflineReminders();

    expect(result.synced).toBe(1);
    expect(notificationService.refreshReminderNotification).toHaveBeenCalledWith(updated);
  });

  test('delete 重放成功后撤销该提醒的通知', async () => {
    reminderApi.deleteReminder.mockResolvedValue({ success: true });
    reminderMongoDBService.getItem.mockImplementation(async key =>
      key === 'offline_operations'
        ? [operation('delete', { id: 'r-delete' }, '2026-12-05T01:00:00Z')]
        : null,
    );

    await notificationService.syncOfflineReminders();

    expect(notificationService.cancelReminderNotification).toHaveBeenCalledWith('r-delete');
  });

  test('create 重放成功后按完整通知 ID 撤销旧通知，再按服务端对象调度', async () => {
    reminderApi.createReminder.mockResolvedValue({
      success: true,
      data: { id: 'server-1', title: '新提醒' },
    });
    reminderMongoDBService.getItem.mockImplementation(async key =>
      key === 'offline_operations'
        ? [
            operation(
              'create',
              {
                id: 'local-1',
                notificationId: 'reminder_local-1',
                title: '新提醒',
              },
              '2026-12-05T01:00:00Z',
            ),
          ]
        : null,
    );

    await notificationService.syncOfflineReminders();

    // AUD-D-005：完整 ID 直接用 cancelNotificationById，绝不二次拼前缀
    expect(notificationService.cancelNotificationById).toHaveBeenCalledWith(
      'reminder_local-1',
    );
    expect(notificationService.cancelReminderNotification).toHaveBeenCalledWith(
      'local-1',
    );
    expect(
      notificationService.cancelNotificationById.mock.calls.some(
        ([id]) => id === 'reminder_reminder_local-1',
      ),
    ).toBe(false);
    expect(notificationService.scheduleReminderNotification).toHaveBeenCalledWith({
      id: 'server-1',
      title: '新提醒',
    });
  });

  test('通知重排失败不影响业务同步结果，操作仍被清除', async () => {
    reminderApi.updateReminder.mockResolvedValue({ success: true, data: { id: 'r1' } });
    notificationService.refreshReminderNotification.mockRejectedValue(
      new Error('通知权限被拒绝'),
    );
    reminderMongoDBService.getItem.mockImplementation(async key =>
      key === 'offline_operations'
        ? [operation('update', { id: 'r1' }, '2026-12-05T01:00:00Z')]
        : null,
    );

    await expect(notificationService.syncOfflineReminders()).resolves.toMatchObject({
      synced: 1,
      failed: 0,
    });
    expect(reminderMongoDBService.removeItem).toHaveBeenCalledWith('offline_operations');
  });

  describe('NA-SYNC-15 本地 id → 服务端 UUID 映射', () => {
    const localId = 'local-reminder-1';
    const serverId = '99999999-9999-5999-8999-999999999999';

    const useStore = initialStore => {
      const store = { ...initialStore };
      reminderMongoDBService.getItem.mockImplementation(async key => store[key] ?? null);
      reminderMongoDBService.setItem.mockImplementation(async (key, value) => {
        store[key] = value;
        return true;
      });
      return store;
    };

    test('离线 create 成功后，同一批次的 update 使用服务端 UUID 而不是本地 id', async () => {
      useStore({
        offline_operations: [
          operation('create', { id: localId, title: '新提醒', due_date: '2026-12-06T01:00:00Z' }, '2026-12-05T01:00:00Z'),
          operation('update', { id: localId, title: '改过的提醒', due_date: '2026-12-06T02:00:00Z' }, '2026-12-05T02:00:00Z'),
        ],
      });
      reminderApi.createReminder.mockResolvedValue({
        success: true,
        data: { id: serverId, title: '新提醒', due_date: '2026-12-06T01:00:00Z' },
      });
      reminderApi.updateReminder.mockResolvedValue({
        success: true,
        data: { id: serverId, title: '改过的提醒' },
      });

      const result = await notificationService.syncOfflineReminders();

      expect(result).toMatchObject({ synced: 2, failed: 0 });
      expect(reminderApi.updateReminder).toHaveBeenCalledWith(
        serverId,
        expect.objectContaining({ id: serverId, title: '改过的提醒' }),
      );
      // 映射在 create 成功时落盘，供后续批次的 update/delete 继续使用
      expect(reminderMongoDBService.setItem).toHaveBeenCalledWith(
        'offline_reminder_id_map',
        { [localId]: serverId },
      );
    });

    test('跨批次重放时用持久化映射解析本地 id', async () => {
      useStore({
        offline_operations: [
          operation('update', { id: localId, title: '跨批次更新' }, '2026-12-05T03:00:00Z'),
        ],
        offline_reminder_id_map: { [localId]: serverId },
      });
      reminderApi.updateReminder.mockResolvedValue({ success: true, data: { id: serverId } });

      await notificationService.syncOfflineReminders();

      expect(reminderApi.updateReminder).toHaveBeenCalledWith(
        serverId,
        expect.objectContaining({ title: '跨批次更新' }),
      );
    });

    test('删除从未上行过的本地提醒不调用服务端，但清空操作记录', async () => {
      useStore({
        offline_operations: [
          operation('delete', { id: localId }, '2026-12-05T04:00:00Z'),
        ],
      });

      const result = await notificationService.syncOfflineReminders();

      expect(reminderApi.deleteReminder).not.toHaveBeenCalled();
      expect(result).toMatchObject({ synced: 1, failed: 0 });
      expect(reminderMongoDBService.removeItem).toHaveBeenCalledWith('offline_operations');
    });

    test('本地提醒尚未 create 成功时 update 失败并保留操作，不伪装成功', async () => {
      useStore({
        offline_operations: [
          operation('update', { id: localId, title: '未同步更新' }, '2026-12-05T05:00:00Z'),
        ],
      });

      await expect(notificationService.syncOfflineReminders()).rejects.toThrow(
        '1个离线操作同步失败',
      );
      expect(reminderApi.updateReminder).not.toHaveBeenCalled();
      expect(reminderMongoDBService.setItem).toHaveBeenCalledWith(
        'offline_operations',
        expect.arrayContaining([expect.objectContaining({ operation: 'update' })]),
      );
    });
  });
});
