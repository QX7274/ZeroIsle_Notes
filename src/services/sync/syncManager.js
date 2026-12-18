/**
 * 同步管理器（兼容层，已废弃）
 *
 * 历史问题：旧实现把 `mongoDBService`（实际是 ../database/mongoDBAdapter 的本地 Realm 适配器）
 * 当作“远端存储”，`syncNotes`/`pullFromServer` 从不发起 HTTP 请求，却把本地记录标记为已同步
 * 并返回成功。这会在真机上造成“显示已同步、服务端没有数据”的假成功。
 *
 * 真实同步链路已统一到：
 * - 上行：`src/services/notes/noteUplink.js`（经 `syncService` 的离线队列）
 * - 下行：`src/services/notes/notePull.js`（经 `syncService.pullChanges()`）
 *
 * 本模块仅保留导出与方法名，全部委托给 `syncService`，避免旧调用方拿到假结果。
 * 新代码请直接使用 `src/services/sync/syncService.js`。
 */

import syncService from './syncService';
import { classifySyncError } from './syncErrorRecovery';
import { logService } from '../../utils/logService';

const DEPRECATED_MESSAGE = 'syncManager 已废弃：同步已统一由 syncService 执行，请勿再把本地 Realm 当作服务端';

class SyncManager {
  constructor() {
    this.isSyncing = false;
    this.lastSyncTime = null;
  }

  /**
   * 初始化：委托真实同步服务（加载游标/离线队列/监听网络）
   */
  async initialize() {
    return syncService.initialize();
  }

  /**
   * 全量同步：处理离线队列 + 拉取远端更新
   * @throws {Error} 离线或同步失败时抛出真实错误（不再返回假的 true）
   */
  async syncAll() {
    logService.warn(DEPRECATED_MESSAGE);
    return syncService.sync();
  }

  /**
   * 同步待处理操作：委托真实离线队列
   */
  async syncPendingOperations() {
    logService.warn(DEPRECATED_MESSAGE);
    return syncService.processOfflineQueue();
  }

  /**
   * 下行拉取：委托 notePull 游标分页
   */
  async pullFromServer() {
    logService.warn(DEPRECATED_MESSAGE);
    return syncService.pullChanges();
  }

  /**
   * 以下按集合的方法已无独立实现：统一走一次真实同步，
   * 不做任何“只标记本地 is_synced”的假写。
   */
  async syncNotes() {
    return this.syncAll();
  }

  async syncTags() {
    return this.syncAll();
  }

  async syncCategories() {
    return this.syncAll();
  }

  async syncSettings() {
    return this.syncAll();
  }

  /** 委托 syncService 配置离线队列/同步请求的退避重试参数。 */
  setRetryOptions(options) {
    logService.warn(DEPRECATED_MESSAGE);
    if (typeof syncService.setRetryOptions === 'function') {
      return syncService.setRetryOptions(options);
    }
    return null;
  }

  /** 委托 syncService 取消进行中的重试等待。 */
  cancelPendingRetries() {
    logService.warn(DEPRECATED_MESSAGE);
    if (typeof syncService.cancelPendingRetries === 'function') {
      return syncService.cancelPendingRetries();
    }
    return 0;
  }

  setClientResetRecoveryOptions() {
    logService.warn('syncManager.setClientResetRecoveryOptions 已无效：Client Reset 备份由 realmConfig.onError 处理');
  }

  getClientResetState() {
    return null;
  }

  /**
   * 同步错误分类（保留旧接线）：委托 syncErrorRecovery.classifySyncError，
   * 并把分类结果挂回错误对象，供 UI/日志复用。
   * @param {Error} error 原始错误
   * @param {string} scene 场景描述
   * @returns {Object} 分类结果
   * @private
   */
  _classifyAndLogError(error, scene) {
    const classification = classifySyncError(error);
    logService.warn(`[sync] ${scene} 错误分类: ${classification.category} (retryable=${classification.retryable}) - ${classification.userMessage}`);

    if (error && typeof error === 'object' && !Object.isFrozen(error)) {
      try {
        error.syncCategory = classification.category;
        error.syncRetryable = classification.retryable;
        error.syncUserMessage = classification.userMessage;
      } catch (assignError) {
        // 错误对象不可扩展时忽略
      }
    }

    return classification;
  }
}

export { SyncManager };

// 创建单例实例（延迟初始化，避免导入即注册网络监听导致双重同步入口）
const syncManager = new SyncManager();

export default syncManager;
