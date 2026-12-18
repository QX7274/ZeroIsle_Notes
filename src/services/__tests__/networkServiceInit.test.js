/**
 * NetworkService 初始化与恢复监听（NA-SYNC-11）。
 *
 * 背景：`networkService.initialize()` 此前从未被调用，`isOnline()` 恒为默认
 * false，启动同步被误判为离线直接跳过，网络恢复后也没有 NetInfo 监听。
 * 这里锁住三件事：
 * - initialize 读取真实 NetInfo 状态并只注册一次长期监听；
 * - 网络从离线恢复时发出兼容历史 'change' 的事件，供 SyncService 重放队列；
 * - initialize 幂等，重复调用不会叠加监听。
 */
const mockNetInfo = {
  fetch: jest.fn(),
  addEventListener: jest.fn(),
};

jest.mock('@react-native-community/netinfo', () => ({
  __esModule: true,
  default: mockNetInfo,
}));

jest.mock('../../config', () => ({API_URL: 'http://127.0.0.1:8001'}));

jest.mock('../database/realmService', () => ({
  __esModule: true,
  default: {findOne: jest.fn(async () => null)},
}));

jest.mock('../auth/authService', () => ({
  __esModule: true,
  default: {syncAuthStateOnNetworkRestore: jest.fn(async () => undefined)},
}));

const {networkService} = require('../network/networkService');

describe('NetworkService 初始化与网络恢复', () => {
  let netInfoHandler;

  beforeEach(() => {
    jest.clearAllMocks();
    networkService.destroy();
    // 恢复事件会动态 import authService 做认证同步；Jest 不执行动态 import，
    // 这里只验证网络状态与事件，认证同步由 auth 域测试覆盖。
    jest
      .spyOn(networkService, 'handleNetworkRestore')
      .mockResolvedValue(undefined);
    mockNetInfo.fetch.mockResolvedValue({
      isConnected: true,
      isInternetReachable: true,
      type: 'wifi',
    });
    mockNetInfo.addEventListener.mockImplementation(handler => {
      netInfoHandler = handler;
      return jest.fn();
    });
  });

  afterEach(() => {
    networkService.destroy();
    jest.restoreAllMocks();
  });

  it('初始化后读取真实状态并只注册一次长期监听', async () => {
    await networkService.initialize();

    expect(mockNetInfo.fetch).toHaveBeenCalledTimes(1);
    expect(mockNetInfo.addEventListener).toHaveBeenCalledTimes(1);
    expect(networkService.isOnline()).toBe(true);

    await networkService.initialize();
    expect(mockNetInfo.addEventListener).toHaveBeenCalledTimes(1);
  });

  it('网络恢复时更新在线状态并发出 change 事件，供同步服务重放队列', async () => {
    mockNetInfo.fetch.mockResolvedValue({
      isConnected: false,
      isInternetReachable: false,
      type: 'none',
    });
    await networkService.initialize();
    expect(networkService.isOnline()).toBe(false);

    const onChange = jest.fn();
    const unsubscribe = networkService.addListener('change', onChange);

    netInfoHandler({
      isConnected: true,
      isInternetReachable: true,
      type: 'wifi',
    });

    expect(networkService.isOnline()).toBe(true);
    expect(onChange).toHaveBeenCalledWith(
      expect.objectContaining({isOnline: true, connectionType: 'wifi'}),
    );

    unsubscribe();
  });
});
