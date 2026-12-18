/**
 * 同步服务 - 负责在本地Realm数据库和后端MongoDB之间同步数据
 *
 * 同步服务提供以下功能：
 * 1. 数据同步：在本地数据库和云端数据库之间同步数据
 * 2. 增量同步：只同步自上次同步以来发生变化的数据
 * 3. 冲突解决：解决本地和云端数据冲突
 * 4. 离线队列：在离线状态下将操作存入队列，在网络恢复后执行
 * 5. 同步状态管理：管理同步状态和进度
 * 6. 错误处理：处理同步过程中的错误
 */

import { AppState } from 'react-native';
import realmService from '../database/realmService';
import { logService } from '../../utils/logService';
import { networkService } from '../network/networkService';
import apiClient from '../api/apiClient';
import { SYNC_EVENTS } from './syncEvents';
import * as syncUtils from './syncUtils';
import { eventEmitter } from '../utils/eventEmitter';
import STORAGE_KEYS from '../../constants/storageKeys';
import { pullNotes } from '../notes/notePull';
import { resolveServerTagIds } from '../notes/noteTags';
import { resolveServerCategoryId } from '../notes/noteCategory';
import { planNoteSyncOutcome, resolveServerNoteId } from './noteSyncReplay';
import { getCurrentSyncUserId, isOwnedByUser } from './syncOwner';
import { createRetryController } from './syncErrorRecovery';

class SyncService {
  constructor() {
    this.initialized = false;
    this.initializationPromise = null;
    this.syncQueue = [];
    this.lastSyncTime = null;
    this.notesCursor = null;
    this.isSyncing = false;
    this.syncInterval = null;
    this.listeners = [];
    this.offlineQueue = [];
    this.networkListenerUnsubscribe = null;
    // RISK-SYNC-RECOVER-001：离线队列/同步请求的可取消指数退避重试。
    this.retryOptions = { maxRetries: 2, baseMs: 500, maxMs: 5000, jitter: 0.2 };
    this.activeRetryControllers = new Set();
  }

  /** 配置退避重试（测试/调用方可调小退避时间）。 */
  setRetryOptions(options = {}) {
    if (!options || typeof options !== 'object') {
      return { ...this.retryOptions };
    }
    ['maxRetries', 'baseMs', 'maxMs', 'jitter'].forEach(key => {
      const value = Number(options[key]);
      if (Number.isFinite(value) && value >= 0) {
        this.retryOptions[key] = value;
      }
    });
    return { ...this.retryOptions };
  }

  /** 取消所有进行中的重试等待，返回被取消的控制器数量。 */
  cancelPendingRetries() {
    let cancelled = 0;
    for (const controller of Array.from(this.activeRetryControllers)) {
      try {
        controller.cancel();
      } catch (error) {
        // 单个控制器取消失败不影响其它控制器
      }
      cancelled += 1;
    }
    this.activeRetryControllers.clear();
    return cancelled;
  }

  async _runWithRetry(task) {
    const controller = createRetryController(this.retryOptions);
    this.activeRetryControllers.add(controller);
    try {
      return await controller.run(task);
    } finally {
      this.activeRetryControllers.delete(controller);
    }
  }

  /**
   * 初始化同步服务
   */
  async initialize() {
    if (this.initialized) {return Promise.resolve();}

    if (this.initializationPromise) {
      return this.initializationPromise;
    }

    this.initializationPromise = new Promise(async (resolve, reject) => {
      try {
        // 确保Realm服务已初始化
        await realmService.initialize();

        // 加载上次同步时间
        await this.loadLastSyncTime();

        // 加载笔记下行游标（服务端分页游标，保证多设备增量拉取）
        await this.loadNotesCursor();

        // 加载离线队列
        await this.loadOfflineQueue();

        // 设置网络状态监听
        this.setupNetworkListeners();

        // 设置自动同步
        this.setupAutoSync();

        this.initialized = true;
        logService.info('同步服务初始化成功');
        resolve();
      } catch (error) {
        logService.error('同步服务初始化失败', error);
        reject(error);
      }
    });

    return this.initializationPromise;
  }

  /**
   * 加载上次同步时间
   * @private
   */
  async loadLastSyncTime() {
    try {
      const lastSyncItem = await realmService.findOne('StorageItem', { key: STORAGE_KEYS.LAST_SYNC_TIME });
      const lastSyncValue = lastSyncItem?.value;

      if (lastSyncValue) {
        const parsedTime = new Date(lastSyncValue);
        this.lastSyncTime = Number.isNaN(parsedTime.getTime()) ? null : parsedTime;
        logService.info('加载上次同步时间', { lastSyncTime: this.lastSyncTime });
      } else {
        this.lastSyncTime = null;
        logService.info('没有找到上次同步时间');
      }
    } catch (error) {
      logService.error('加载上次同步时间失败', error);
      this.lastSyncTime = null;
    }
  }

  /**
   * 保存上次同步时间
   * @param {Date} time 同步时间
   * @private
   */
  async saveLastSyncTime(time) {
    try {
      const syncTime = time || new Date();
      const syncTimeValue = syncTime.toISOString();
      const existingRecord = await realmService.findOne('StorageItem', { key: STORAGE_KEYS.LAST_SYNC_TIME });

      if (existingRecord) {
        await realmService.update('StorageItem', existingRecord.key, {
          value: syncTimeValue,
          updated_at: new Date(),
        });
      } else {
        await realmService.create('StorageItem', {
          key: STORAGE_KEYS.LAST_SYNC_TIME,
          value: syncTimeValue,
          created_at: new Date(),
          updated_at: new Date(),
        });
      }

      this.lastSyncTime = syncTime;
      logService.info('保存同步时间', { syncTime: syncTimeValue });
    } catch (error) {
      logService.error('保存同步时间失败', error);
      throw error;
    }
  }

  /**
   * 加载笔记下行游标
   * @private
   */
  async loadNotesCursor() {
    try {
      const record = await realmService.findOne('StorageItem', { key: STORAGE_KEYS.SYNC_NOTES_CURSOR });
      this.notesCursor = (record && record.value) || null;
    } catch (error) {
      logService.error('加载笔记同步游标失败', error);
      this.notesCursor = null;
    }
  }

  /**
   * 保存笔记下行游标
   * @param {string|null} cursor
   * @private
   */
  async saveNotesCursor(cursor) {
    this.notesCursor = cursor || null;
    if (!this.notesCursor) {
      return;
    }
    try {
      const existingRecord = await realmService.findOne('StorageItem', { key: STORAGE_KEYS.SYNC_NOTES_CURSOR });
      if (existingRecord) {
        await realmService.update('StorageItem', existingRecord.key, {
          value: this.notesCursor,
          updated_at: new Date(),
        });
      } else {
        await realmService.create('StorageItem', {
          key: STORAGE_KEYS.SYNC_NOTES_CURSOR,
          value: this.notesCursor,
          created_at: new Date(),
          updated_at: new Date(),
        });
      }
    } catch (error) {
      logService.error('保存笔记同步游标失败', error);
    }
  }

  /**
   * 加载离线队列
   * @private
   */
  async loadOfflineQueue() {
    try {
      const currentUserId = await getCurrentSyncUserId();
      const offlineOperations = await realmService.find('OfflineQueue', { status: 'pending' });
      // AUD-F-007：只加载当前用户的操作，避免换账号后重放上一账号的改动。
      this.offlineQueue = (offlineOperations || [])
        .filter(operation => isOwnedByUser(operation, currentUserId))
        .map(op => op?._id)
        .filter(Boolean);
      logService.info('加载离线队列', { count: this.offlineQueue.length });
    } catch (error) {
      logService.error('加载离线队列失败', error);
      this.offlineQueue = [];
      throw error;
    }
  }

  /**
   * 设置网络状态监听
   * @private
   */
  setupNetworkListeners() {
    if (this.networkListenerUnsubscribe) {
      this.networkListenerUnsubscribe();
      this.networkListenerUnsubscribe = null;
    }

    this.networkListenerUnsubscribe = networkService.addListener('change', async (status) => {
      if (status?.isOnline && !this.isSyncing) {
        // 网络恢复连接，优先同步关键数据
        logService.info('网络已连接，优先同步关键数据');
        await this.syncKeyData();

        // 然后处理离线队列中的操作
        if (this.offlineQueue.length > 0) {
          logService.info('处理离线队列中的操作', { count: this.offlineQueue.length });
          await this.sync();
        }
      }
    });
  }

  /**
   * 设置自动同步
   * @private
   */
  setupAutoSync() {
    // 每2分钟尝试同步一次关键信息
    this.syncInterval = setInterval(async () => {
      if (networkService.isOnline() && !this.isSyncing) {
        // 自动同步关键信息
        await this.syncKeyData();
      }
    }, 2 * 60 * 1000);
  }

  /**
   * 同步关键数据
   * 自动同步用户信息、设置等关键数据
   * @returns {Promise<Object>} 同步结果
   */
  async syncKeyData() {
    if (this.isSyncing) {
      throw new Error('同步已在进行中');
    }

    if (!networkService.isOnline()) {
      throw new Error('网络离线，无法同步');
    }

    this.isSyncing = true;
    logService.info('开始同步关键数据...');

    // 通知监听器同步开始
    this.notifyListeners(SYNC_EVENTS.SYNC_STARTED, {
      timestamp: new Date(),
      type: 'key-data',
    });

    try {
      // 1. 获取需要同步的关键数据
      const keyData = {
        timestamp: new Date().toISOString(),
      };

      // 获取用户信息
      const user = await realmService.findOne('User', {});
      if (user) {
        keyData.user = user;
      }

      // 获取设置信息
      const settings = await realmService.findOne('Settings', {});
      if (settings) {
        keyData.settings = settings;
      }

      // 2. 发送同步请求到专门的关键数据同步API
      if (Object.keys(keyData).length > 1) { // 至少有timestamp和一个数据对象
        const result = await apiClient.post('/sync/key-data/', keyData);

        if (!result || !result.success) {
          throw new Error(result?.error || '同步关键数据失败');
        }

        // 3. 处理返回的数据
        if (result.results) {
          logService.info('关键数据同步结果', result.results);

          // 如果服务器返回了更新的设置，更新本地设置
          if (result.results.settings && result.results.settings.success) {
            logService.info('设置同步成功');
          }

          // 如果服务器返回了更新的用户信息，更新本地用户信息
          if (result.results.user && result.results.user.success) {
            logService.info('用户信息同步成功');
          }
        }
      }

      // 4. 更新同步时间
      const syncTime = new Date();
      await this.saveLastSyncTime(syncTime);

      logService.info('关键数据同步成功');

      // 通知监听器同步完成
      this.notifyListeners(SYNC_EVENTS.SYNC_COMPLETED, {
        timestamp: syncTime,
        type: 'key-data',
      });

      return {
        success: true,
        timestamp: syncTime,
      };
    } catch (error) {
      logService.error('同步关键数据失败', error);

      // 通知监听器同步失败
      this.notifyListeners(SYNC_EVENTS.SYNC_FAILED, {
        error: syncUtils.parseSyncError(error),
        type: 'key-data',
      });

      // 后台自动同步失败时给出系统通知（设置页可关闭）
      await this.notifyBackgroundSyncFailure(error);

      throw error;
    } finally {
      this.isSyncing = false;
    }
  }

  /**
   * 后台同步失败通知：仅应用不在前台时发送，避免前台重复打扰。
   * 受设置页总开关与“同步通知”开关控制。
   * @private
   */
  async notifyBackgroundSyncFailure(error) {
    try {
      if (AppState.currentState === 'active') {
        return;
      }

      const settings =
        require('../../redux/store').default.getState()?.settings || {};
      const masterEnabled =
        settings.notificationEnabled !== false &&
        settings.notifications !== false;
      if (!masterEnabled || settings.syncNotification === false) {
        return;
      }

      const { default: notificationService } = await import(
        '../notification/notificationService'
      );
      await notificationService.initialize?.();
      notificationService.showNotification({
        title: '同步失败',
        message:
          error?.message || '后台同步未完成，请检查网络后重试。',
        channelId: 'default-channel',
        priority: 'default',
        importance: 'default',
        data: { type: 'sync-failure' },
      });
    } catch (notifyError) {
      logService.warn?.('发送同步失败通知失败', notifyError);
    }
  }

  /**
   * 添加离线操作
   * @param {string} type 操作类型 ('create', 'update', 'delete')
   * @param {string} collection 集合名称
   * @param {string} documentId 文档ID
   * @param {Object} data 操作数据
   * @returns {Promise<string>} 操作ID
   */
  async addOfflineOperation(type, collection, documentId, data) {
    try {
      await this.initialize();

      // 使用工具函数创建同步操作对象
      const operation = syncUtils.createSyncOperation(type, collection, documentId, data);
      const currentUserId = await getCurrentSyncUserId();

      // 创建离线队列项
      const createdOperation = await realmService.create('OfflineQueue', {
        _id: realmService.createObjectId(),
        entity_id: operation.document_id,
        entity_type: operation.collection,
        operation: operation.type,
        data: JSON.stringify(operation.data),
        user_id: currentUserId,
        status: 'pending',
        created_at: new Date(),
        updated_at: new Date(),
        retry_count: 0,
        priority: 0,
      });
      const operationId = createdOperation?._id || createdOperation;

      // 添加到内存队列
      this.offlineQueue.push(operationId);

      // 通知监听器
      this.notifyListeners(SYNC_EVENTS.OFFLINE_OPERATION_ADDED, {
        operationId,
        type,
        collection,
        documentId,
      });

      // 如果在线，尝试立即同步
      if (networkService.isOnline() && !this.isSyncing) {
        this.sync();
      }

      return operationId;
    } catch (error) {
      logService.error('添加离线操作失败', error);
      throw error;
    }
  }

  /**
   * 添加离线操作（兼容旧版本）
   * @param {Object} operation 操作对象
   * @returns {Promise<string>} 操作ID
   * @deprecated 使用 addOfflineOperation(type, collection, documentId, data) 代替
   */
  async addToSyncQueue(operation) {
    try {
      if (!operation.type || !operation.collection || !operation.data) {
        throw new Error('无效的离线操作');
      }

      return this.addOfflineOperation(
        operation.type,
        operation.collection,
        operation.document_id,
        operation.data
      );
    } catch (error) {
      logService.error('添加离线操作失败', error);
      throw error;
    }
  }

  /**
   * 同步数据
   * @returns {Promise<Object>} 同步结果
   */
  async sync() {
    if (this.isSyncing) {
      throw new Error('同步已在进行中');
    }

    if (!networkService.isOnline()) {
      throw new Error('网络离线，无法同步');
    }

    this.isSyncing = true;
    this.notifyListeners(SYNC_EVENTS.SYNC_STARTED, { timestamp: new Date() });

    try {
      // 1. 先处理离线队列
      this.notifyListeners(SYNC_EVENTS.QUEUE_PROCESSING_STARTED);
      const queueResult = await this.processOfflineQueue();
      this.notifyListeners(SYNC_EVENTS.QUEUE_PROCESSING_COMPLETED, queueResult);
      if (!queueResult.success) {
        this.notifyListeners(SYNC_EVENTS.QUEUE_PROCESSING_FAILED, {
          code: 'QUEUE_PARTIAL_OR_FAILED',
          message: '离线队列处理存在失败项',
          details: queueResult,
        });
      }

      // 2. 然后从服务器拉取更新
      this.notifyListeners(SYNC_EVENTS.PULL_STARTED);
      const pullResult = await this.pullChanges();
      this.notifyListeners(SYNC_EVENTS.PULL_COMPLETED, pullResult);
      if (!pullResult.success) {
        this.notifyListeners(SYNC_EVENTS.PULL_FAILED, pullResult.error || {
          code: 'PULL_PARTIAL_OR_FAILED',
          message: '拉取远端更新存在失败项',
          details: pullResult.summary,
        });
      }

      const success = !!queueResult.success && !!pullResult.success;
      const partialSuccess = !success && (
        (queueResult.processed || 0) > 0 ||
        (pullResult.count || 0) > 0
      );

      if (!success) {
        this.notifyListeners(SYNC_EVENTS.SYNC_FAILED, {
          code: 'SYNC_PARTIAL_OR_FAILED',
          message: '同步流程存在失败项',
          details: {
            queueResult,
            pullResult,
          },
        });
        throw new Error('同步流程存在失败项');
      }

      // 3. 更新同步时间
      const syncTime = new Date();
      await this.saveLastSyncTime(syncTime);

      this.notifyListeners(SYNC_EVENTS.SYNC_COMPLETED, {
        timestamp: syncTime,
        queueProcessed: queueResult.processed,
        queueFailed: queueResult.failed || 0,
        changesPulled: pullResult.count,
        pullFailed: pullResult.failed || 0,
        partialSuccess,
        success,
        totalTime: Date.now() - syncTime.getTime(),
      });

      return {
        success,
        partialSuccess,
        timestamp: syncTime,
        queueResult,
        pullResult,
      };
    } catch (error) {
      logService.error('同步失败', error);

      const parsedError = syncUtils.parseSyncError(error);
      this.notifyListeners(SYNC_EVENTS.SYNC_FAILED, parsedError);
      throw error;
    } finally {
      this.isSyncing = false;
    }
  }

  /**
   * 处理离线队列
   * @private
   * @returns {Promise<Object>} 处理结果
   */
  async processOfflineQueue() {
    if (this.offlineQueue.length === 0) {
      return { processed: 0, success: true };
    }

    logService.info('开始处理离线队列', { count: this.offlineQueue.length });

    let processed = 0;
    let failed = 0;
    let skipped = 0;

    // 复制队列，避免处理过程中的修改
    const queue = [...this.offlineQueue];
    const currentUserId = await getCurrentSyncUserId();

    // 按集合分组操作
    const operationsByCollection = {};

    for (const operationId of queue) {
      try {
        const operation = await realmService.findById('OfflineQueue', operationId);
        if (!operation || operation.status === 'synced') {
          continue;
        }

        // AUD-F-007：换账号后不得重放上一账号的离线操作。
        if (!isOwnedByUser(operation, currentUserId)) {
          logService.info('跳过非当前用户的离线操作', { operationId });
          skipped++;
          continue;
        }

        // 将操作添加到相应的集合组
        const entityType = operation.entity_type || operation.collection;
        const entityId = operation.entity_id || operation.document_id;

        if (!entityType) {
          continue;
        }

        if (!operationsByCollection[entityType]) {
          operationsByCollection[entityType] = [];
        }

        operationsByCollection[entityType].push({
          id: operationId,
          operation,
          entityId,
        });
      } catch (error) {
        logService.error(`获取离线操作失败: ${operationId}`, error);
      }
    }

    // 处理每个集合的操作
    for (const collection in operationsByCollection) {
      const operations = operationsByCollection[collection];

      // 准备同步数据
      const syncData = {
        timestamp: new Date().toISOString(),
      };

      // 处理不同类型的集合
      switch (collection) {
        case 'Note':
        case 'Notes': {
          syncData.notes = [];
          const noteOperations = [];

          for (const { id, operation, entityId } of operations) {
            try {
              const data = JSON.parse(operation.data);
              // AUD-A-010：队列里存的是本地标签名称；/sync/notes/ 会把字段原样 $set，
              // 必须换成服务端标签 UUID，否则会把名称写进 ReferenceField。
              if (data && Array.isArray(data.tags)) {
                data.tags = await resolveServerTagIds(data.tags);
              }
              // 服务端 Note.id 是 UUIDField，本地 _id 多为 24 位 ObjectId；
              // 必须走 noteUplink 的派生/回写规则，否则后端判非法 UUID 记 failed（AUD-F-001）。
              let localNote = null;
              try {
                localNote = await realmService.findById('Note', entityId);
              } catch (lookupError) {
                logService.warn('读取本地笔记失败，按派生规则生成服务端ID', lookupError);
              }
              const serverId = resolveServerNoteId(entityId, localNote);
              data._id = serverId;
              data._operation = operation.operation || operation.type;
              // NA-ORG-08：/sync/notes/ 只认 category（UUID），本地快照里的
              // category_id 是 ObjectId，按名称映射后再上行，否则服务端分类丢失。
              const hasCategoryField =
                Object.prototype.hasOwnProperty.call(data, 'category_id') ||
                Object.prototype.hasOwnProperty.call(data, 'category');
              const operationName = String(
                operation.operation || operation.type || '',
              ).toLowerCase();
              if (
                hasCategoryField &&
                operationName !== 'delete' &&
                operationName !== 'permanent_delete'
              ) {
                const rawCategoryId =
                  data.category_id != null ? data.category_id : data.category;
                data.category =
                  rawCategoryId != null && String(rawCategoryId) !== ''
                    ? await resolveServerCategoryId(rawCategoryId)
                    : null;
                delete data.category_id;
              }
              syncData.notes.push(data);
              noteOperations.push({ id, serverId });
            } catch (error) {
              logService.error(`处理笔记操作数据失败: ${id}`, error);
              await this.updateOperationError(id, error);
              failed++;
            }
          }

          // 发送同步请求
          if (syncData.notes.length > 0) {
            try {
              const result = await this._runWithRetry(async () => {
                const response = await apiClient.post('/sync/notes/', syncData);
                if (!response || response.success === false) {
                  throw new Error(
                    response?.error ||
                      (response?.errors && response.errors[0] && response.errors[0].message) ||
                      '同步笔记失败',
                  );
                }
                return response;
              });

              // 只有服务端明确接受（未出现在 failed/conflict 明细中）的项才算同步成功。
              const outcomes = planNoteSyncOutcome(noteOperations, result);
              for (const outcome of outcomes) {
                if (outcome.action === 'mark_synced') {
                  await realmService.update('OfflineQueue', outcome.id, {
                    status: 'synced',
                    completed_at: new Date(),
                    updated_at: new Date(),
                    error: null,
                  });

                  // 从内存队列中移除
                  const index = this.offlineQueue.indexOf(outcome.id);
                  if (index !== -1) {
                    this.offlineQueue.splice(index, 1);
                  }

                  processed++;
                } else if (outcome.action === 'mark_conflict') {
                  // 服务端获胜：保留一条 conflict 记录供排查，但不再自动重放（避免覆盖服务端新版本）。
                  await realmService.update('OfflineQueue', outcome.id, {
                    status: 'conflict',
                    error: outcome.rejection.message,
                    updated_at: new Date(),
                  });
                  const index = this.offlineQueue.indexOf(outcome.id);
                  if (index !== -1) {
                    this.offlineQueue.splice(index, 1);
                  }
                  failed++;
                } else {
                  // 失败项必须留在队列中等待下次同步，绝不静默移除。
                  await this.updateOperationError(
                    outcome.id,
                    new Error(outcome.rejection.message),
                  );
                  failed++;
                }
              }
            } catch (error) {
              logService.error('同步笔记失败', error);

              // 更新操作状态（仅包含已成功构造的请求，解析失败的项已在上面计过）
              for (const { id } of noteOperations) {
                await this.updateOperationError(id, error);
                failed++;
              }
            }
          }
          break;
        }

        case 'Reminder':
        case 'Reminders':
          syncData.reminders = [];
          for (const { id, operation, entityId } of operations) {
            try {
              const data = JSON.parse(operation.data);
              data._id = entityId;
              data._operation = operation.operation || operation.type;
              syncData.reminders.push(data);
            } catch (error) {
              logService.error(`处理提醒操作数据失败: ${id}`, error);
            }
          }

          // 发送同步请求
          if (syncData.reminders.length > 0) {
            try {
              const result = await apiClient.post('/sync/reminders/', syncData);

              // 处理结果
              if (result && result.success) {
                // 标记操作为已同步
                for (const { id } of operations) {
                  await realmService.update('OfflineQueue', id, {
                    status: 'synced',
                    completed_at: new Date(),
                    updated_at: new Date(),
                    error: null,
                  });

                  // 从内存队列中移除
                  const index = this.offlineQueue.indexOf(id);
                  if (index !== -1) {
                    this.offlineQueue.splice(index, 1);
                  }

                  processed++;
                }
              } else {
                throw new Error(result?.error || '同步提醒失败');
              }
            } catch (error) {
              logService.error('同步提醒失败', error);

              // 更新操作状态
              for (const { id } of operations) {
                await this.updateOperationError(id, error);
                failed++;
              }
            }
          }
          break;

        case 'Settings':
          syncData.settings = {};
          for (const { id, operation } of operations) {
            try {
              const data = JSON.parse(operation.data);
              // 合并设置数据
              syncData.settings = { ...syncData.settings, ...data };
            } catch (error) {
              logService.error(`处理设置操作数据失败: ${id}`, error);
            }
          }

          // 发送同步请求
          if (Object.keys(syncData.settings).length > 0) {
            try {
              const result = await apiClient.post('/sync/settings/', syncData);

              // 处理结果
              if (result && result.success) {
                // 标记操作为已同步
                for (const { id } of operations) {
                  await realmService.update('OfflineQueue', id, {
                    status: 'synced',
                    completed_at: new Date(),
                    updated_at: new Date(),
                    error: null,
                  });

                  // 从内存队列中移除
                  const index = this.offlineQueue.indexOf(id);
                  if (index !== -1) {
                    this.offlineQueue.splice(index, 1);
                  }

                  processed++;
                }
              } else {
                throw new Error(result?.error || '同步设置失败');
              }
            } catch (error) {
              logService.error('同步设置失败', error);

              // 更新操作状态
              for (const { id } of operations) {
                await this.updateOperationError(id, error);
                failed++;
              }
            }
          }
          break;

        case 'User':
        case 'Users':
          // 用户相关操作
          for (const { id, operation } of operations) {
            try {
              const data = JSON.parse(operation.data);

              // 只保留关键用户信息字段
              const keyUserInfo = {};
              if (data) {
                const keyFields = ['username', 'email', 'profile', 'settings', 'preferences'];
                keyFields.forEach(field => {
                  if (data[field] !== undefined) {
                    keyUserInfo[field] = data[field];
                  }
                });
              }

              let result;
              switch (operation.type) {
                case 'create':
                  // 用户创建操作通常由注册处理，这里跳过
                  result = { message: '用户创建操作由注册处理' };
                  break;
                case 'update':
                  // 只同步关键用户信息
                  result = await apiClient.put('/auth/profile/', keyUserInfo);
                  break;
                case 'delete':
                  // 用户删除操作需要特殊处理，这里跳过
                  result = { message: '用户删除操作需要特殊处理' };
                  break;
                default:
                  throw new Error(`未知的操作类型: ${operation.type}`);
              }

              // 标记为已同步
              await realmService.update('OfflineQueue', id, {
                status: 'synced',
                completed_at: new Date(),
                updated_at: new Date(),
                error: null,
              });

              // 从内存队列中移除
              const index = this.offlineQueue.indexOf(id);
              if (index !== -1) {
                this.offlineQueue.splice(index, 1);
              }

              processed++;
            } catch (error) {
              logService.error(`处理用户操作失败: ${id}`, error);
              await this.updateOperationError(id, error);
              failed++;
            }
          }
          break;

        default:
          // 未支持的集合不应标记为同步成功，保留在队列中并记为失败以便后续扩展处理
          for (const { id } of operations) {
            await this.updateOperationError(id, new Error(`未支持的集合同步: ${collection}`));
            failed++;
          }
          break;
      }
    }

    return {
      processed,
      failed,
      skipped,
      remaining: this.offlineQueue.length,
      success: failed === 0,
    };
  }

  /**
   * 更新操作错误信息
   * @param {string} operationId 操作ID
   * @param {Error} error 错误对象
   * @private
   */
  async updateOperationError(operationId, error) {
    try {
      const operation = await realmService.findById('OfflineQueue', operationId);
      if (operation) {
        await realmService.update('OfflineQueue', operationId, {
          status: 'failed',
          retry_count: (operation.retry_count || 0) + 1,
          error: error.message,
          updated_at: new Date(),
        });
      }
    } catch (updateError) {
      logService.error(`更新离线操作重试次数失败: ${operationId}`, updateError);
      throw updateError;
    }
  }

  /**
   * 从服务器拉取更新
   * @private
   * @returns {Promise<Object>} 拉取结果
   */
  async pullChanges() {
    try {
      // 构建查询参数
      const params = {};
      if (this.lastSyncTime) {
        params.since = this.lastSyncTime.toISOString();
      }

      // 从新的同步API获取更新
      logService.info('从服务器拉取最新数据', params);
      const response = await apiClient.get('/sync/data/', { params });

      if (!response || !response.success) {
        throw new Error(response?.error || '从服务器拉取更新失败');
      }

      const data = response.data || {};
      let totalCount = 0;
      const summary = {
        notes: { processed: 0, failed: 0, skipped: 0 },
        reminders: { processed: 0, failed: 0, skipped: 0 },
        settings: { processed: 0, failed: 0 },
        user: { processed: 0, failed: 0 },
      };

      // --- 安全写入：避免在 realm.write 中混用 async ---
      const pendingOperations = await Promise.all(
        this.offlineQueue.map(id => realmService.findById('OfflineQueue', id).catch(() => null))
      );
      // AUD-F-004：OfflineQueue 的 schema 是 entity_type/entity_id，
      // 不能再用不存在的 collection/document_id（否则 pending 集合恒空，拉取会覆盖本地未上传编辑）。
      const resolveEntityType = op => op?.entity_type || op?.collection;
      const resolveEntityId = op => op?.entity_id || op?.document_id;
      const offlineNoteIds = new Set(
        pendingOperations
          .filter(op => {
            const entityType = resolveEntityType(op);
            return entityType === 'Note' || entityType === 'Notes';
          })
          .map(resolveEntityId)
          .filter(Boolean)
      );
      const offlineReminderIds = new Set(
        pendingOperations
          .filter(op => {
            const entityType = resolveEntityType(op);
            return entityType === 'Reminder' || entityType === 'Reminders';
          })
          .map(resolveEntityId)
          .filter(Boolean)
      );

      // 笔记：走专用分页拉取（/sync/notes/），按 metadata.server_id 对齐两端身份
      if (offlineNoteIds.size > 0) {
        logService.info('存在未同步的本地笔记修改', { count: offlineNoteIds.size });
      }
      const notesPull = await pullNotes({
        realmService,
        cursor: this.notesCursor,
        isPending: (serverId, existing) =>
          offlineNoteIds.has(serverId) || !!(existing && offlineNoteIds.has(existing._id)),
      });
      if (notesPull.success) {
        summary.notes.processed += notesPull.pulled;
        summary.notes.skipped += notesPull.skipped;
        summary.notes.failed += notesPull.failed;
        totalCount += notesPull.pulled;
        await this.saveNotesCursor(notesPull.nextCursor);
      } else {
        summary.notes.failed += Math.max(notesPull.failed, 1);
        logService.error('拉取笔记失败', { error: notesPull.error, errors: notesPull.errors });
      }

      // 处理提醒更新
      if (data.reminders && Array.isArray(data.reminders)) {
        logService.info('从服务器拉取提醒更新', { count: data.reminders.length });
        for (const reminder of data.reminders) {
          try {
            if (!reminder?._id) {
              summary.reminders.failed++;
              continue;
            }
            if (offlineReminderIds.has(reminder._id)) {
              logService.info(`跳过提醒更新，因为存在本地未同步的修改: ${reminder._id}`);
              summary.reminders.skipped++;
              continue;
            }
            const existingReminder = await realmService.findOne('Reminder', { _id: reminder._id });
            if (existingReminder) {
              await realmService.update('Reminder', existingReminder._id, reminder);
            } else {
              await realmService.create('Reminder', reminder);
            }
            summary.reminders.processed++;
            totalCount++;
          } catch (reminderError) {
            summary.reminders.failed++;
            logService.error('处理提醒更新失败', reminderError);
          }
        }
      }

      // 处理设置更新
      if (data.settings && typeof data.settings === 'object') {
        try {
          logService.info('从服务器拉取设置更新');
          const existingSettings = await realmService.findOne('Settings', {});
          if (existingSettings) {
            await realmService.update('Settings', existingSettings._id, data.settings);
          } else {
            await realmService.create('Settings', data.settings);
          }
          summary.settings.processed++;
        } catch (settingsError) {
          summary.settings.failed++;
          logService.error('处理设置更新失败', settingsError);
        }
      }

      // 处理用户信息更新
      if (data.user && typeof data.user === 'object') {
        try {
          logService.info('从服务器拉取用户信息更新');
          const keyFields = ['username', 'email', 'profile', 'settings', 'preferences', 'avatar', 'updated_at'];
          const keyUserInfo = keyFields.reduce((acc, field) => {
            if (data.user[field] !== undefined) {
              acc[field] = data.user[field];
            }
            return acc;
          }, { _id: data.user._id || realmService.createObjectId() });

          const existingUser = data.user._id
            ? await realmService.findById('User', data.user._id)
            : await realmService.findOne('User', {});

          if (existingUser) {
            await realmService.update('User', existingUser._id, keyUserInfo);
          } else {
            await realmService.create('User', keyUserInfo);
          }
          summary.user.processed++;
        } catch (userError) {
          summary.user.failed++;
          logService.error('处理用户信息更新失败', userError);
        }
      }

      const totalFailed = summary.notes.failed + summary.reminders.failed + summary.settings.failed + summary.user.failed;

      return {
        success: totalFailed === 0,
        partialSuccess: totalCount > 0 && totalFailed > 0,
        count: totalCount,
        failed: totalFailed,
        summary,
        timestamp: response.timestamp,
      };
    } catch (error) {
      logService.error('从服务器拉取更新失败', error);
      throw error;
    }
  }

  /**
   * 添加同步事件监听器
   * @param {string} event 事件名称
   * @param {Function} listener 监听器函数
   * @returns {Function} 移除监听器的函数
   */
  addListener(event, listener) {
    if (typeof listener !== 'function') {
      throw new Error('监听器必须是函数');
    }

    eventEmitter.addListener(event, listener);

    return () => {
      eventEmitter.removeListener(event, listener);
    };
  }

  /**
   * 通知所有监听器
   * @param {string} event 事件名称
   * @param {Object} data 事件数据
   * @private
   */
  notifyListeners(event, data = {}) {
    try {
      eventEmitter.emit(event, data);
    } catch (error) {
      logService.error(`通知同步事件监听器失败: ${event}`, error);
    }
  }

  /**
   * 获取同步状态
   * @returns {Object} 同步状态
   */
  getSyncStatus() {
    return {
      initialized: this.initialized,
      isSyncing: this.isSyncing,
      lastSyncTime: this.lastSyncTime,
      offlineQueueLength: this.offlineQueue.length,
      isOnline: networkService.isOnline(),
    };
  }

  /**
   * 获取格式化的同步状态描述
   * @returns {string} 格式化的状态描述
   */
  getFormattedSyncStatus() {
    return syncUtils.formatSyncStatus(this.getSyncStatus());
  }

  /**
   * 获取离线队列
   * @returns {Promise<Array>} 离线队列
   */
  async getOfflineQueue() {
    await this.initialize();

    try {
      const offlineOperations = await realmService.find('OfflineQueue', { status: 'pending' });
      return offlineOperations || [];
    } catch (error) {
      logService.error('获取离线队列失败', error);
      throw error;
    }
  }

  /**
   * 清空离线队列
   * @returns {Promise<boolean>} 是否成功
   */
  async clearOfflineQueue() {
    await this.initialize();

    try {
      // AUD-F-006：清空所有状态（pending/failed/conflict/syncing），
      // 仅删 pending 会留下失败项，下次同步继续补传旧改动。
      const offlineOperations = await realmService.find('OfflineQueue', {});
      for (const operation of offlineOperations || []) {
        await realmService.deleteById('OfflineQueue', operation._id);
      }

      // SyncInfo 记录同样属于离线同步状态，必须一起清除。
      try {
        const syncInfos = await realmService.find('SyncInfo', {});
        for (const syncInfo of syncInfos || []) {
          await realmService.deleteById('SyncInfo', syncInfo._id);
        }
      } catch (syncInfoError) {
        logService.warn('清空 SyncInfo 失败', syncInfoError);
      }

      // apiClient 自带的离线请求队列是第二套存储，清空时必须一起处理。
      try {
        if (typeof apiClient.clearOfflineQueue === 'function') {
          await apiClient.clearOfflineQueue();
        }
      } catch (apiQueueError) {
        logService.warn('清空 apiClient 离线队列失败', apiQueueError);
      }

      // 重置离线同步服务的内存队列（存在时）。
      try {
        const offlineModule = require('../offline/offlineSyncService');
        const offlineSyncService = offlineModule.default || offlineModule;
        offlineSyncService.clearSyncQueue?.();
      } catch (memoryQueueError) {
        logService.warn('重置离线同步内存队列失败', memoryQueueError);
      }

      // 清空内存队列
      this.offlineQueue = [];
      this.syncQueue = [];

      return true;
    } catch (error) {
      logService.error('清空离线队列失败', error);
      throw error;
    }
  }

  /**
   * 设置自动同步间隔
   * @param {number} intervalMinutes 同步间隔（分钟）
   */
  setAutoSyncInterval(intervalMinutes) {
    // 清除现有的同步间隔
    if (this.syncInterval) {
      clearInterval(this.syncInterval);
      this.syncInterval = null;
    }

    // 设置新的同步间隔
    if (intervalMinutes > 0) {
      this.syncInterval = setInterval(async () => {
        if (networkService.isOnline() && !this.isSyncing) {
          await this.sync();
        }
      }, intervalMinutes * 60 * 1000);

      logService.info(`设置自动同步间隔为 ${intervalMinutes} 分钟`);
    } else {
      logService.info('禁用自动同步');
    }
  }

  /**
   * 清理资源
   */
  cleanup() {
    if (this.syncInterval) {
      clearInterval(this.syncInterval);
      this.syncInterval = null;
    }

    if (this.networkListenerUnsubscribe) {
      this.networkListenerUnsubscribe();
      this.networkListenerUnsubscribe = null;
    }

    this.listeners = [];
    this.initialized = false;
    this.initializationPromise = null;

    logService.info('同步服务资源已清理');
  }
}

const syncService = new SyncService();

module.exports = syncService;
module.exports.default = syncService;
module.exports.syncService = syncService;
module.exports.SyncService = SyncService;
