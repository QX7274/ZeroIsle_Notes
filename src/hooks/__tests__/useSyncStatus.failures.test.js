/**
 * NA-SYNC-19：useSyncStatus 的失败明细接线。
 *
 * 只验证 Hook 对 loadSyncFailures 的初始化与手动同步后刷新；
 * 具体读取规则在 syncFailureService.test.js 覆盖。
 */

const mockSyncStatus = {
  isSyncing: false,
  lastSyncTime: null,
  queueLength: 0,
  isOnline: true,
  autoSyncEnabled: true,
};
const mockSyncWithServer = jest.fn(async () => ({ success: true }));
const mockRetryFailedItems = jest.fn(async () => ({ success: true }));
const mockLoadSyncFailures = jest.fn(async () => ({ count: 0, items: [] }));

jest.mock('../../services/offline/offlineSyncService', () => ({
  __esModule: true,
  offlineSyncService: {
    initialize: jest.fn(async () => {}),
    getSyncStatus: jest.fn(() => mockSyncStatus),
    syncWithServer: (...args) => mockSyncWithServer(...args),
    retryFailedItems: (...args) => mockRetryFailedItems(...args),
    startAutoSync: jest.fn(),
    stopAutoSync: jest.fn(),
    cleanSyncQueue: jest.fn(async () => 0),
  },
}));

jest.mock('../../services/network/networkService', () => ({
  networkService: {
    addNetworkListener: jest.fn(() => ({})),
    removeNetworkListener: jest.fn(),
    isOnline: jest.fn(() => true),
  },
}));

jest.mock('../../services/sync/syncFailureService', () => ({
  loadSyncFailures: (...args) => mockLoadSyncFailures(...args),
}));

jest.mock('../../utils/logService', () => ({
  logService: { error: jest.fn(), warn: jest.fn(), info: jest.fn() },
}));

import {renderHook, waitFor, act} from '@testing-library/react-native';
import useSyncStatus from '../useSyncStatus';

describe('useSyncStatus 失败明细', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockSyncWithServer.mockResolvedValue({success: true});
    mockLoadSyncFailures.mockResolvedValue({count: 0, items: []});
  });

  test('初始化后暴露失败数量与明细', async () => {
    mockLoadSyncFailures.mockResolvedValue({
      count: 2,
      items: [{id: 'SyncInfo:a'}, {id: 'OfflineQueue:b'}],
    });

    const {result} = renderHook(() => useSyncStatus());

    await waitFor(() => expect(result.current.failedCount).toBe(2));
    expect(result.current.failedItems).toHaveLength(2);
  });

  test('手动同步后刷新失败明细', async () => {
    const {result} = renderHook(() => useSyncStatus());
    await waitFor(() => expect(mockLoadSyncFailures).toHaveBeenCalled());

    mockLoadSyncFailures.mockResolvedValue({count: 0, items: []});
    await act(async () => {
      await result.current.syncNow();
    });

    expect(mockSyncWithServer).toHaveBeenCalledTimes(1);
    expect(result.current.failedCount).toBe(0);
    expect(result.current.failedItems).toEqual([]);
  });

  test('重试失败项调用 retryFailedItems 并刷新失败明细', async () => {
    const {result} = renderHook(() => useSyncStatus());
    await waitFor(() => expect(mockLoadSyncFailures).toHaveBeenCalled());

    mockLoadSyncFailures.mockResolvedValue({count: 0, items: []});
    await act(async () => {
      await result.current.retryFailed();
    });

    expect(mockRetryFailedItems).toHaveBeenCalledTimes(1);
    expect(mockSyncWithServer).not.toHaveBeenCalled();
    expect(result.current.failedCount).toBe(0);
  });
});
