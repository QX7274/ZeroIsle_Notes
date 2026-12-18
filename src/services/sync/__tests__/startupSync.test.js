const mockSyncService = {
  initialize: jest.fn(),
  setAutoSyncInterval: jest.fn(),
  sync: jest.fn(),
};

jest.mock('../../network/networkService', () => ({
  __esModule: true,
  networkService: { isOnline: jest.fn(), initialize: jest.fn() },
}));
jest.mock('../../app/configService', () => ({
  __esModule: true,
  configService: { getConfig: jest.fn() },
}));
jest.mock('../../../utils/logService', () => ({
  __esModule: true,
  logService: { info: jest.fn(), warn: jest.fn(), error: jest.fn() },
}));
jest.mock('../syncOwner', () => ({
  __esModule: true,
  getCurrentSyncUserId: jest.fn(),
}));
jest.mock('../syncService', () => ({
  __esModule: true,
  syncService: mockSyncService,
}));

const { networkService } = require('../../network/networkService');
const { configService } = require('../../app/configService');
const { getCurrentSyncUserId } = require('../syncOwner');
const { runStartupSync } = require('../startupSync');

describe('runStartupSync', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    networkService.isOnline.mockReturnValue(true);
    networkService.initialize.mockResolvedValue(undefined);
    getCurrentSyncUserId.mockResolvedValue('user-1');
    configService.getConfig.mockResolvedValue({
      sync: { syncOnAppStart: true, autoSync: true, syncInterval: 600000 },
    });
    mockSyncService.initialize.mockResolvedValue(undefined);
    mockSyncService.setAutoSyncInterval.mockReturnValue(undefined);
    mockSyncService.sync.mockResolvedValue({
      success: true,
      queueResult: { processed: 2 },
      pullResult: { count: 3 },
    });
  });

  it('离线时跳过同步，但仍先初始化网络服务以拿到真实状态', async () => {
    networkService.isOnline.mockReturnValue(false);

    await expect(runStartupSync()).resolves.toEqual({ skipped: 'offline' });
    expect(networkService.initialize).toHaveBeenCalledTimes(1);
    expect(mockSyncService.initialize).not.toHaveBeenCalled();
  });

  it('先初始化网络服务再判断在线，避免默认 false 导致启动同步恒跳过', async () => {
    let online = false;
    networkService.isOnline.mockImplementation(() => online);
    networkService.initialize.mockImplementation(async () => {
      online = true;
    });

    const result = await runStartupSync();

    expect(networkService.initialize).toHaveBeenCalledTimes(1);
    expect(mockSyncService.sync).toHaveBeenCalledTimes(1);
    expect(result).toMatchObject({ success: true });
  });

  it('网络服务初始化失败时按当前状态继续，不阻断启动同步', async () => {
    networkService.initialize.mockRejectedValue(new Error('netinfo unavailable'));

    await expect(runStartupSync()).resolves.toMatchObject({ success: true });
    expect(mockSyncService.sync).toHaveBeenCalledTimes(1);
  });

  it('未登录时跳过，不重放上一账号的队列', async () => {
    getCurrentSyncUserId.mockResolvedValue(null);

    await expect(runStartupSync()).resolves.toEqual({ skipped: 'unauthenticated' });
    expect(mockSyncService.sync).not.toHaveBeenCalled();
  });

  it('用户关闭「启动时同步」时跳过', async () => {
    configService.getConfig.mockResolvedValue({
      sync: { syncOnAppStart: false, autoSync: true },
    });

    await expect(runStartupSync()).resolves.toEqual({ skipped: 'disabled' });
    expect(mockSyncService.initialize).not.toHaveBeenCalled();
  });

  it('在线且已登录时初始化、应用配置并执行队列重放+拉取', async () => {
    const result = await runStartupSync();

    expect(mockSyncService.initialize).toHaveBeenCalledTimes(1);
    expect(mockSyncService.setAutoSyncInterval).toHaveBeenCalledWith(10);
    expect(mockSyncService.sync).toHaveBeenCalledTimes(1);
    expect(result).toMatchObject({ success: true, queueProcessed: 2, pulled: 3 });
  });

  it('关闭自动同步时把定时器清零，但仍执行一次启动同步', async () => {
    configService.getConfig.mockResolvedValue({
      sync: { syncOnAppStart: true, autoSync: false, syncInterval: 600000 },
    });

    await runStartupSync();

    expect(mockSyncService.setAutoSyncInterval).toHaveBeenCalledWith(0);
    expect(mockSyncService.sync).toHaveBeenCalledTimes(1);
  });

  it('同步失败只返回失败结果，不向启动流程抛错', async () => {
    mockSyncService.sync.mockRejectedValue(new Error('partial failure'));

    await expect(runStartupSync()).resolves.toMatchObject({
      success: false,
      error: 'partial failure',
    });
  });
});
