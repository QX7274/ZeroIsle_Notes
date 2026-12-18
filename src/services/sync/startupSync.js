/**
 * 启动同步（NA-SYNC-04/11）
 *
 * 背景：此前只有「设置 → 同步」与「离线数据」页会初始化 SyncService；
 * 新设备/清缓存后启动只打开 Realm，既不拉取服务端笔记，也不重放离线队列。
 *
 * 这里在应用启动后以非阻塞方式执行一次：
 * 1. 未登录/离线/用户关闭「启动时同步」→ 跳过；
 * 2. 初始化 SyncService（幂等），按配置校准自动同步间隔；
 * 3. 先重放离线队列，再从服务端分页拉取笔记。
 *
 * 任何失败只记录日志，不阻断启动；本地数据与队列保留，等待下次网络恢复/启动重试。
 */
import { networkService } from '../network/networkService';
import { configService } from '../app/configService';
import { logService } from '../../utils/logService';
import { getCurrentSyncUserId } from './syncOwner';

let inFlight = null;

const resolveIntervalMinutes = rawInterval => {
  const value = Number(rawInterval);
  if (!Number.isFinite(value) || value <= 0) {
    return 30;
  }
  return Math.max(1, Math.round(value / 60000));
};

const resolveSyncService = () => {
  // 延迟 require：避免 App 启动模块在测试环境拉起 apiClient/Realm 全链路。
  const syncModule = require('./syncService');
  return syncModule.syncService || syncModule.default || syncModule;
};

export const runStartupSync = async ({ force = false } = {}) => {
  if (inFlight && !force) {
    return inFlight;
  }

  const task = (async () => {
    // NA-SYNC-11：NetworkService 此前从未初始化，isOnline() 恒为默认 false，
    // 启动同步会被误判为离线直接跳过，网络恢复时也没有 NetInfo 监听。
    // 这里幂等初始化（已初始化时立即返回），再按真实状态判断。
    if (typeof networkService.initialize === 'function') {
      try {
        await networkService.initialize();
      } catch (error) {
        logService.warn('网络服务初始化失败，按当前状态判断', error);
      }
    }

    if (!networkService.isOnline()) {
      return { skipped: 'offline' };
    }

    const currentUserId = await getCurrentSyncUserId();
    if (!currentUserId) {
      return { skipped: 'unauthenticated' };
    }

    let config = null;
    try {
      config = await configService.getConfig();
    } catch (error) {
      logService.warn('读取同步配置失败，按默认配置尝试启动同步', error);
    }

    if (config?.sync?.syncOnAppStart === false) {
      return { skipped: 'disabled' };
    }

    const syncService = resolveSyncService();
    await syncService.initialize();

    if (config?.sync?.autoSync === false) {
      syncService.setAutoSyncInterval(0);
    } else {
      syncService.setAutoSyncInterval(
        resolveIntervalMinutes(config?.sync?.syncInterval),
      );
    }

    const result = await syncService.sync();
    return {
      success: !!result?.success,
      queueProcessed: result?.queueResult?.processed || 0,
      pulled: result?.pullResult?.count || 0,
    };
  })();

  inFlight = task
    .catch(error => {
      logService.warn('启动同步失败，保留本地数据等待下次重试', error);
      return {
        success: false,
        error: (error && error.message) || 'startup_sync_failed',
      };
    })
    .finally(() => {
      inFlight = null;
    });

  return inFlight;
};

export default { runStartupSync };
