/**
 * 离线同步服务 - 提供离线数据同步功能
 */

import realmService from '../database/realmService';
import apiClient from '../api/apiClient';
import { networkService } from '../network/networkService';
import { configService } from '../app/configService';
import { getCurrentSyncUserId, isOwnedByUser, normalizeUserId } from '../sync/syncOwner';
import { resolveServerTagIds } from '../notes/noteTags';
import { resolveServerCategoryId } from '../notes/noteCategory';
import { toServerNoteId } from '../notes/noteServerId';
import { pushNoteSafe } from '../notes/noteUplink';
import { getNoteServerId } from '../../utils/noteMetadata';
import {
  normalizeAttachmentResponse,
  buildAttachmentRecord,
  appendAttachmentToNote,
} from '../notes/attachmentSync';
import { unwrapResponse } from '../api/unwrapResponse';
import {
  isServerUuid,
  buildAnnotationServerPayload,
  buildAnnotationUpdatePayload,
  loadAnnotationIdMap,
  saveAnnotationIdMap,
  applyAnnotationIdMappings,
  removeAnnotationFromCache,
  rewritePendingAnnotationQueues,
  findPendingAnnotationCreate,
  mergeAnnotationIntoQueueItem,
} from '../notes/annotationSync';
// offlineStorageService 已删除，使用 realmService

// 服务端笔记主键是 UUID；从服务端下行到本地的笔记 _id 本身就是 UUID，
// 不能再哈希一次（否则重放会创建一条新的重复笔记）。
const SERVER_UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

class OfflineSyncService {
  constructor() {
    this.initialized = false;
    this.initializationPromise = null;
    this.isSyncing = false;
    this.syncInterval = null;
    this.lastSyncTime = null;
    this.syncQueue = [];
    this.networkListener = null;
    this.syncInProgress = {};
    this.MAX_OFFLINE_RETRIES = 3;
    this.BASE_RETRY_DELAY_MS = 800;

    this.SYNC_STATUS = {
      PENDING: 'pending',
      SYNCING: 'syncing',
      SYNCED: 'synced',
      FAILED: 'failed',
    };
  }

  /**
   * 初始化离线同步服务
   */
  async initialize() {
    if (this.initialized) {return Promise.resolve();}

    if (this.initializationPromise) {
      return this.initializationPromise;
    }

    this.initializationPromise = new Promise(async (resolve, reject) => {
      try {
        // 初始化配置服务
        await configService.initialize();

        // 获取同步配置
        const config = await configService.getConfig();
        const syncConfig = config.sync || {};

        // 设置同步间隔
        this.syncIntervalTime = syncConfig.interval || 5 * 60 * 1000; // 默认5分钟

        // 加载上次同步时间
        this.lastSyncTime = await this.getLastSyncTime();

        // 加载同步队列
        await this.loadSyncQueue();

        // 添加网络状态监听
        this.setupNetworkListener();

        // 启动自动同步
        if (syncConfig.autoSync !== false) {
          this.startAutoSync();
        }

        this.initialized = true;
        console.info('离线同步服务初始化成功');
        resolve();
      } catch (error) {
        console.error('离线同步服务初始化失败', error);
        reject(error);
      }
    });

    return this.initializationPromise;
  }

  /**
   * 设置网络状态监听
   * @private
   */
  setupNetworkListener() {
    // 移除旧的监听器
    if (this.networkListener) {
      networkService.removeListener('network:change', this.networkListener);
    }

    // 添加新的监听器
    this.networkListener = networkService.addListener('network:change', async (state) => {
      // 当网络恢复在线时，尝试同步 SyncInfo 和 Realm OfflineQueue。
      if (state.isOnline && !this.isSyncing) {
        const hasOfflineQueue = await this.hasPendingOfflineQueue();
        if (this.syncQueue.length > 0 || hasOfflineQueue) {
          await this.syncWithServer();
        }
      }
    });
  }

  /**
   * 启动自动同步
   */
  startAutoSync() {
    // 清除旧的定时器
    if (this.syncInterval) {
      clearInterval(this.syncInterval);
    }

    // 设置新的定时器
    this.syncInterval = setInterval(async () => {
      if (networkService.isOnline() && !this.isSyncing) {
        const hasOfflineQueue = await this.hasPendingOfflineQueue();
        if (this.syncQueue.length > 0 || hasOfflineQueue) {
          await this.syncWithServer();
        }
      }
    }, this.syncIntervalTime);

    console.info(`自动同步已启动，间隔: ${this.syncIntervalTime / 1000}秒`);
  }

  /**
   * 停止自动同步
   */
  stopAutoSync() {
    if (this.syncInterval) {
      clearInterval(this.syncInterval);
      this.syncInterval = null;

      console.info('自动同步已停止');
    }
  }

  /**
   * 清空内存同步队列与进行中锁（AUD-F-006：清空离线数据时同步重置）
   */
  clearSyncQueue() {
    this.syncQueue = [];
    this.syncInProgress = {};
  }

  /**
   * 获取上次同步时间
   * @returns {Promise<Date|null>} 上次同步时间
   * @private
   */
  async getLastSyncTime() {
    try {
      const timeString = await configService.get('sync.lastSyncTime');
      return timeString ? new Date(timeString) : null;
    } catch (error) {
      console.error('获取上次同步时间失败', error);
      throw error;
    }
  }

  /**
   * 设置上次同步时间
   * @param {Date} time 同步时间
   * @private
   */
  async setLastSyncTime(time = new Date()) {
    try {
      this.lastSyncTime = time;
      await configService.set('sync.lastSyncTime', time.toISOString());
    } catch (error) {
      console.error('设置上次同步时间失败', error);
      throw error;
    }
  }

  /**
   * 加载同步队列
   * @private
   */
  async loadSyncQueue() {
    try {
      // 初始化空队列
      this.syncQueue = [];

      // 确保Realm服务已初始化
      if (!realmService || !realmService.initialized) {
        console.warn('Realm服务未初始化，无法加载同步队列');
        throw new Error('Realm服务未初始化，无法加载同步队列');
      }

      try {
        // 获取Realm实例
        const realm = await realmService.getRealm();

        if (!realm) {
          console.warn('无法获取Realm实例，无法加载同步队列');
          throw new Error('无法获取Realm实例，无法加载同步队列');
        }

        // 查询待同步的项
        const pendingSyncItems = realm.objects('SyncInfo').filtered(`status = "${this.SYNC_STATUS.PENDING}"`).sorted('priority', true);

        if (pendingSyncItems && pendingSyncItems.length > 0) {
          // 转换为普通对象
          this.syncQueue = Array.from(pendingSyncItems).map(item => ({
            id: item._id,
            entity_id: item.entity_id,
            entity_type: item.entity_type,
            operation: item.operation,
            data: item.data ? JSON.parse(item.data) : {},
            priority: item.priority || 0,
            clientOpId: item.clientOpId || null,
            deviceId: item.deviceId || item.device_id || null,
          }));
        }
      } catch (realmError) {
        console.error('从Realm加载同步队列失败', realmError);
        throw realmError;
      }

      console.info(`同步队列加载完成，共${this.syncQueue.length}项`);
    } catch (error) {
      console.error('加载同步队列失败', error);
      this.syncQueue = [];
      throw error;
    }
  }

  /**
   * 检查生产 Realm OfflineQueue 是否有待重放操作。
   * @returns {Promise<boolean>} 是否存在待同步的离线操作
   */
  async hasPendingOfflineQueue() {
    try {
      const realm = await realmService.getRealm();
      const currentUserId = await getCurrentSyncUserId();
      const pendingItems = Array.from(
        realm.objects('OfflineQueue').filtered(
          `status == "${this.SYNC_STATUS.PENDING}" OR (status == "${this.SYNC_STATUS.FAILED}" AND retry_count < $0)`,
          this.MAX_OFFLINE_RETRIES
        )
      ).filter(item => isOwnedByUser(item, currentUserId));
      return pendingItems.length > 0;
    } catch (error) {
      console.warn('检查 OfflineQueue 失败', error);
      return false;
    }
  }

  /**
   * 添加到同步队列
   * @param {Object} item 同步项
   * @returns {Promise<string>} 同步项ID
   */
  async addToSyncQueue(item) {
    try {
      await this.initialize();

      const { entity_id, entity_type, operation, data, priority = 0 } = item;
      const deviceId = (await configService.get('device.id')) || data?.deviceId || data?.device_id || 'unknown';
      const clientOpId = item?.clientOpId || data?.clientOpId || `sync_${realmService.createObjectId()}`;
      // AUD-F-007：记录真实 owner，重放时才能按账号隔离。
      const ownerId = normalizeUserId(data?.user_id) || (await getCurrentSyncUserId());

      if (!entity_id || !entity_type || !operation) {
        throw new Error('缺少必要的同步信息');
      }

      if (!realmService || !realmService.initialized) {
        throw new Error('Realm服务未初始化，无法持久化同步队列');
      }

      const realm = await realmService.getRealm();
      if (!realm) {
        throw new Error('无法获取Realm实例，无法持久化同步队列');
      }

      let syncInfoId;
      realm.write(() => {
        const newSyncInfo = realm.create('SyncInfo', {
          _id: realmService.createObjectId(),
          entity_id,
          entity_type,
          user_id: ownerId,
          operation,
          data: JSON.stringify(data || {}),
          priority,
          status: this.SYNC_STATUS.PENDING,
          created_at: new Date(),
          updated_at: new Date(),
          device_id: deviceId,
          deviceId,
          clientOpId,
        });
        syncInfoId = newSyncInfo._id;
      });

      this.syncQueue.push({
        id: syncInfoId,
        entity_id,
        entity_type,
        operation,
        data,
        priority,
        clientOpId,
        deviceId,
      });

      this.syncQueue.sort((a, b) => b.priority - a.priority);

      if (networkService.isOnline() && !this.isSyncing) {
        this.syncWithServer();
      }

      return syncInfoId;
    } catch (error) {
      console.error('添加到同步队列失败', error);
      throw error;
    }
  }

  /**
   * 与服务器同步
   * @returns {Promise<Object>} 同步结果
   */
  async syncWithServer() {
    if (this.isSyncing) {
      throw new Error('同步已在进行中');
    }

    if (!networkService.isOnline()) {
      throw new Error('网络连接不可用');
    }

    try {
      this.isSyncing = true;

      // 1. 优先重放 OfflineQueue (来自各业务模块的离线操作)
      const offlineQueueResult = await this.processOfflineQueue();

      // 2. 处理 SyncInfo 队列（仅标签等有真实 REST 的实体，见 processSyncItem）
      const queueCopy = [...this.syncQueue];
      const successItems = [];
      const failedItems = [];
      const skippedItems = [];

      for (const item of queueCopy) {
        try {
          if (this.syncInProgress[item.id]) {
            skippedItems.push(item.id);
            continue;
          }

          this.syncInProgress[item.id] = true;
          await this.processSyncItem(item);
          successItems.push(item);

          delete this.syncInProgress[item.id];
        } catch (error) {
          delete this.syncInProgress[item.id];
          console.error(`处理同步项失败: ${item.id}`, error);
          failedItems.push({ ...item, error: error.message });
          await this._markSyncInfoFailed(item.id, error.message);
        }
      }

      // 从队列中移除成功的项
      this.syncQueue = this.syncQueue.filter(item =>
        !successItems.some(successItem => successItem.id === item.id)
      );

      const hasSyncInfoFailures = failedItems.length > 0;
      const hasOfflineFailures = (offlineQueueResult?.failed || 0) > 0;
      const hasFailures = hasSyncInfoFailures || hasOfflineFailures;
      const hasSuccesses = successItems.length > 0 || (offlineQueueResult?.processed || 0) > 0;

      // 更新同步时间：有成功处理时才更新
      if (hasSuccesses) {
        await this.setLastSyncTime();
      }

      if (hasFailures) {
        throw new Error(
          `同步未完成：SyncInfo失败${failedItems.length}项，OfflineQueue失败${offlineQueueResult?.failed || 0}项`
        );
      }

      return {
        success: true,
        partialSuccess: false,
        successCount: successItems.length,
        failedCount: 0,
        skippedCount: skippedItems.length,
        remainingCount: this.syncQueue.length,
        offlineQueue: offlineQueueResult,
        failedItems: [],
      };
    } catch (error) {
      console.error('同步失败', error);
      throw error;
    } finally {
      this.isSyncing = false;
    }
  }

  /**
   * 重置自动重试耗尽的失败项并立即再同步。
   *
   * `processOfflineQueue` 只处理 `retry_count < MAX_OFFLINE_RETRIES` 的 failed 项，
   * 失败面板若直接调用 `syncWithServer`，已耗尽的项永远不会被再次处理。
   * 这里把当前账号的 failed 项重置为 pending/0 次后重新加载队列。
   */
  async retryFailedItems() {
    if (!networkService.isOnline()) {
      throw new Error('网络连接不可用');
    }

    const realm = await realmService.getRealm();
    const currentUserId = await getCurrentSyncUserId();
    const failedOfflineItems = Array.from(
      realm.objects('OfflineQueue').filtered(
        `status == "${this.SYNC_STATUS.FAILED}"`,
      ),
    ).filter(item => isOwnedByUser(item, currentUserId));
    const failedSyncItems = Array.from(
      realm.objects('SyncInfo').filtered(
        `status = "${this.SYNC_STATUS.FAILED}"`,
      ),
    ).filter(item => isOwnedByUser(item, currentUserId));

    if (failedOfflineItems.length === 0 && failedSyncItems.length === 0) {
      return { success: true, retried: 0 };
    }

    const now = new Date();
    realm.write(() => {
      failedOfflineItems.forEach(item => {
        item.status = this.SYNC_STATUS.PENDING;
        item.retry_count = 0;
        item.error = null;
        item.updated_at = now;
      });
      failedSyncItems.forEach(item => {
        item.status = this.SYNC_STATUS.PENDING;
        item.retry_count = 0;
        item.error = null;
        item.updated_at = now;
      });
    });

    await this.loadSyncQueue();
    return this.syncWithServer();
  }

  /**
   * 处理 OfflineQueue 离线队列重放
   * @private
   */
  async processOfflineQueue() {
    try {
      const realm = await realmService.getRealm();
      const currentUserId = await getCurrentSyncUserId();
      const pendingItems = Array.from(
        realm.objects('OfflineQueue').filtered(
          `status == "${this.SYNC_STATUS.PENDING}" OR (status == "${this.SYNC_STATUS.FAILED}" AND retry_count < $0)`,
          this.MAX_OFFLINE_RETRIES
        )
      ).filter(item => isOwnedByUser(item, currentUserId))
        .sort((a, b) => new Date(b.created_at || 0) - new Date(a.created_at || 0));

      if (pendingItems.length === 0) {
        return { success: true, processed: 0, failed: 0, skipped: 0, total: 0 };
      }

      console.info(`[OfflineSync] 开始处理 OfflineQueue, 共 ${pendingItems.length} 项`);

      let processed = 0;
      let failed = 0;
      let skipped = 0;

      for (const item of pendingItems) {
        const lockKey = this._buildOfflineDedupKey(item);

        try {
          // 同一批次里前一个操作（例如删掉未上行的本地注释）可能已把该项标记完成。
          if (String(item.status || '') === this.SYNC_STATUS.SYNCED) {
            skipped += 1;
            continue;
          }

          // 幂等与锁检查
          if (this.syncInProgress[lockKey]) {
            skipped += 1;
            continue;
          }
          this.syncInProgress[lockKey] = true;

          // 标记同步中
          realm.write(() => {
            item.status = this.SYNC_STATUS.SYNCING;
            item.updated_at = new Date();
          });

          // 执行同步
          const data = JSON.parse(item.data || '{}');
          const entityType = String(item.entity_type || '').toLowerCase();

          if (entityType === 'note') {
            // AUD-A-010：队列 data 里的 tags 是本地名称，服务端 /sync/notes/ 会原样 $set，
            // 先解析为标签 UUID；解析失败则抛错，留在队列重试而不是写坏服务端引用。
            const noteData =
              data && Array.isArray(data.tags)
                ? {...data, tags: await resolveServerTagIds(data.tags)}
                : data;
            const entryId = item.entity_id || data?._id || data?.id;
            if (!entryId) {
              throw new Error('离线队列缺少笔记 id');
            }
            // 服务端主键是 UUID，队列里是本地 ObjectId 十六进制串。
            // 直接发送会被 sync_notes 判为非法 id；必须与 noteUplink 使用同一确定性 UUID。
            // 但服务端下行过的笔记 _id 已是 UUID（metadata.server_id 亦存在），必须原样复用。
            const metadataServerId = getNoteServerId(noteData);
            const serverNoteId = metadataServerId
              ? String(metadataServerId)
              : SERVER_UUID_PATTERN.test(String(entryId))
                ? String(entryId)
                : toServerNoteId(entryId);
            // 历史队列里的 updated_at 可能是非法日期；toISOString 抛错会让队列永远重试。
            const queueUpdatedAt =
              noteData?.updated_at ? new Date(noteData.updated_at) : null;
            const clientUpdatedAt =
              queueUpdatedAt && !Number.isNaN(queueUpdatedAt.getTime())
                ? queueUpdatedAt.toISOString()
                : undefined;
            // NA-ORG-08：队列快照里的 category_id 是本地 ObjectId，/sync/notes/
            // 只认 `category`（UUID）且会丢弃 `category_id`。先按名称映射再上行；
            // 映射失败会抛错留在队列重试，不能静默清空服务端分类。
            const hasCategoryField =
              Object.prototype.hasOwnProperty.call(noteData, 'category_id') ||
              Object.prototype.hasOwnProperty.call(noteData, 'category');
            const isDeleteOperation = ['delete', 'permanent_delete'].includes(
              String(item.operation || '').toLowerCase(),
            );
            let serverCategoryId = null;
            if (hasCategoryField && !isDeleteOperation) {
              const rawCategoryId =
                noteData.category_id != null ? noteData.category_id : noteData.category;
              serverCategoryId =
                rawCategoryId != null && String(rawCategoryId) !== ''
                  ? await resolveServerCategoryId(rawCategoryId)
                  : null;
            }
            const {category_id: _localCategoryId, ...noteWithoutLocalCategory} = noteData;
            const syncData = {
              ...noteWithoutLocalCategory,
              _id: serverNoteId,
              id: serverNoteId,
              _operation: item.operation,
              // 服务端 latest 冲突策略需要客户端修改时间；用队列 payload 的编辑时间，
              // 不能用本行上面的 SYNCING 时间（否则永远比服务端新）。
              client_updated_at: clientUpdatedAt,
              clientOpId: item.clientOpId || data.clientOpId || null,
              deviceId: item.deviceId || item.device_id || data.deviceId || data.device_id || null,
            };
            if (hasCategoryField && !isDeleteOperation) {
              syncData.category = serverCategoryId;
            }
            const result = await apiClient.post('/sync/notes/', {
              timestamp: new Date().toISOString(),
              notes: [syncData],
            });
            if (!result || !result.success) {
              throw new Error(result?.error || result?.errors?.[0]?.message || '同步笔记失败');
            }
          } else if (entityType === 'attachment') {
            // 文件本体上传（导入的 PDF/图片/Word/PPT、离线插图）。
            await this.syncAttachmentUpload(data);
          } else if (entityType === 'annotation') {
            // NA-SYNC-14：PDF/画布注释离线写入 OfflineQueue 后必须有真实上行路径。
            await this.syncAnnotationQueueItem(item, data);
          } else {
            // NA-SYNC-13：非笔记/附件实体没有真实上行接口。
            // 旧实现把它写进本地 Realm 再标记成功（假同步），这里改为失败保留审计，
            // 让问题可见而不是静默「已同步」。
            throw new Error(`离线队列暂不支持真实同步的实体类型: ${entityType}`);
          }

          // 标记完成 + 去重收敛（同 clientOpId 或同实体同操作）
          // RISK-SYNC-005：OfflineQueue canonical schema 没有 synced_at，写它会直接抛错；
          // 完成时间统一写 completed_at。
          realm.write(() => {
            item.status = this.SYNC_STATUS.SYNCED;
            item.completed_at = new Date();
            item.updated_at = new Date();
            item.error = null;
          });
          const dedupedCount = this._markDuplicatesAsSynced(realm, item);
          if (dedupedCount > 0) {
            console.info(`[OfflineSync] 幂等去重完成: ${dedupedCount} 项`);
          }

          processed += 1;
          delete this.syncInProgress[lockKey];
        } catch (error) {
          delete this.syncInProgress[lockKey];
          console.error(`[OfflineSync] 处理离线队列项失败: ${item.clientOpId || item._id}`, error);

          const nextRetry = this._toPositiveInt(item.retry_count, 0) + 1;
          const nextStatus = nextRetry >= this.MAX_OFFLINE_RETRIES ? this.SYNC_STATUS.FAILED : this.SYNC_STATUS.PENDING;

          realm.write(() => {
            item.retry_count = nextRetry;
            item.error = error.message;
            item.status = nextStatus;
            item.updated_at = new Date();
          });

          failed += 1;
          if (nextStatus === this.SYNC_STATUS.PENDING) {
            await this._backoffByRetryCount(nextRetry);
          }
        }
      }

      return {
        success: failed === 0,
        partialSuccess: failed > 0 && processed > 0,
        processed,
        failed,
        skipped,
        total: pendingItems.length,
      };
    } catch (err) {
      console.error('[OfflineSync] processOfflineQueue 异常', err);
      throw err;
    }
  }

  /**
   * 重放注释离线操作（NA-SYNC-14）。
   *
   * 队列来源：annotationApi 在离线时写入 OfflineQueue：
   *   - create: entity_id=本地注释 id，data=注释对象（note_id 为本地笔记 id）
   *   - batch_create: entity_id=本地笔记 id，data=注释数组
   *   - update/delete: entity_id=注释 id，data 至少含 id
   *
   * 本地注释 id 在 create 成功前不存在于服务端，必须先 create 再映射；
   * 失败一律抛错留在队列（不写本地假成功）。
   */
  async syncAnnotationQueueItem(item, payload) {
    const realm = await realmService.getRealm();
    const operation = String(item.operation || '').toLowerCase();
    const data = payload && typeof payload === 'object' ? payload : {};

    if (operation === 'batch_create') {
      const annotations = Array.isArray(data)
        ? data
        : Array.isArray(data.annotations)
          ? data.annotations
          : [];
      if (annotations.length === 0) {
        throw new Error('批量注释队列缺少数据');
      }

      const serverPayloads = annotations.map(annotation =>
        buildAnnotationServerPayload(annotation, item.entity_id)
      );
      const response = await apiClient.post('/notes/annotations/batch/', {
        annotations: serverPayloads,
      });
      const created = unwrapResponse(response)?.created;
      if (!Array.isArray(created) || created.length !== annotations.length) {
        throw new Error('批量注释返回数量与请求不一致');
      }

      const idMap = { ...loadAnnotationIdMap(realm) };
      const mappings = {};
      annotations.forEach((annotation, index) => {
        const localId = String(annotation?.id || '');
        const serverAnnotation = created[index] || {};
        const createdId = String(serverAnnotation.id || '');
        if (localId && createdId) {
          idMap[localId] = createdId;
          mappings[localId] = { id: createdId, annotation: serverAnnotation };
        }
      });
      saveAnnotationIdMap(realm, idMap);
      applyAnnotationIdMappings(realm, mappings);
      Object.entries(mappings).forEach(([localId, mapping]) => {
        rewritePendingAnnotationQueues(realm, localId, mapping.id);
      });
      return;
    }

    const localId = String(data.id || item.entity_id || '');
    if (!localId) {
      throw new Error('离线注释缺少 id');
    }
    const idMap = loadAnnotationIdMap(realm);
    const mappedId = idMap[localId] ? String(idMap[localId]) : '';
    const serverId = mappedId || (isServerUuid(localId) ? localId : '');

    if (operation === 'create') {
      const response = await apiClient.post(
        '/notes/annotations/',
        buildAnnotationServerPayload(data)
      );
      const created = unwrapResponse(response);
      const createdId = String(created?.id || '');
      if (!createdId) {
        throw new Error('服务端未返回注释 id');
      }
      saveAnnotationIdMap(realm, { ...idMap, [localId]: createdId });
      applyAnnotationIdMappings(realm, {
        [localId]: { id: createdId, annotation: created },
      });
      rewritePendingAnnotationQueues(realm, localId, createdId);
      return;
    }

    if (operation === 'update') {
      if (!serverId) {
        const pendingCreate = findPendingAnnotationCreate(realm, localId);
        if (pendingCreate) {
          // 老队列里 create 后面的 update：并进 create，等它一次上行。
          mergeAnnotationIntoQueueItem(realm, pendingCreate, data);
          return;
        }
        throw new Error('注释尚未创建到服务端，无法更新');
      }
      await apiClient.patch(
        `/notes/annotations/${serverId}/`,
        buildAnnotationUpdatePayload(data)
      );
      if (serverId !== localId) {
        saveAnnotationIdMap(realm, { ...idMap, [localId]: serverId });
        applyAnnotationIdMappings(realm, { [localId]: { id: serverId } });
      }
      return;
    }

    if (operation === 'delete') {
      if (!serverId) {
        const pendingCreate = findPendingAnnotationCreate(realm, localId);
        if (pendingCreate) {
          realm.write(() => {
            pendingCreate.status = this.SYNC_STATUS.SYNCED;
            pendingCreate.completed_at = new Date();
            pendingCreate.updated_at = new Date();
            pendingCreate.error = 'cancelled_by_delete';
          });
        }
        removeAnnotationFromCache(realm, localId);
        return;
      }
      await apiClient.delete(`/notes/annotations/${serverId}/`);
      removeAnnotationFromCache(realm, localId);
      if (serverId !== localId) {
        removeAnnotationFromCache(realm, serverId);
      }
      return;
    }

    throw new Error(`未知的注释操作: ${operation}`);
  }

  /**
   * 重放附件文件本体上传。
   * 队列 data: {noteId, fileUri, fileName, mimeType, replaceUri}
   * 上传成功后把附件 URL 写回 Note.attachments，并替换正文里的本地 URI。
   */
  async syncAttachmentUpload(data) {
    const realm = await realmService.getRealm();
    const localNoteId = data?.noteId || data?.note_id;
    const fileUri = data?.fileUri || data?.file_uri;
    if (!localNoteId || !fileUri) {
      throw new Error('附件队列缺少笔记或文件地址');
    }

    const note = realm.objectForPrimaryKey
      ? realm.objectForPrimaryKey('Note', String(localNoteId))
      : null;
    if (!note) {
      throw new Error('附件所属笔记不存在');
    }

    let serverNoteId = getNoteServerId(note);
    if (!serverNoteId) {
      const pushed = await pushNoteSafe(note, realm);
      if (!pushed.pushed) {
        throw new Error(
          pushed.reason === 'offline'
            ? '离线，稍后重试附件上传'
            : '笔记上行失败，稍后重试附件上传',
        );
      }
      serverNoteId = pushed.serverId;
    }

    const payload = new FormData();
    payload.append('file', {
      uri: fileUri,
      name: data.fileName || 'attachment',
      type: data.mimeType || 'application/octet-stream',
    });
    payload.append('note', String(serverNoteId));
    const response = await apiClient.post('/notes/attachments/', payload, {
      headers: { 'Content-Type': 'multipart/form-data' },
    });
    const normalized = normalizeAttachmentResponse(response);
    const record = buildAttachmentRecord(normalized, { localUri: fileUri });
    const applied = appendAttachmentToNote(realm, note, record, {
      replaceUri: data.replaceUri || null,
      url: normalized.url,
    });
    if (!applied) {
      throw new Error('附件写回笔记失败');
    }

    // 附件写回改变了 Note.attachments：补一条最新的笔记队列快照。
    // 不能随即 PUT：PUT 只接受 serializer 声明字段，且会把服务端 updated_at 刷新到
    // 当前时刻，随后的队列重放（唯一能保存 pdfAnnotations/pages 等字段的路径）会被
    // 判为「服务端更新」而忽略。快照交给 `/sync/notes/` 重放落库。
    const now = new Date();
    const plainNote = typeof note.toJSON === 'function' ? note.toJSON() : { ...note };
    realm.write(() => {
      realm.create('OfflineQueue', {
        _id: `offline_note_${note._id}_attachment_${now.getTime()}`,
        entity_id: String(note._id),
        entity_type: 'Note',
        operation: 'update',
        data: JSON.stringify(plainNote),
        status: 'pending',
        retry_count: 0,
        created_at: now,
        updated_at: now,
        updatedAt: now,
        priority: 0,
      }, 'modified');
    });
  }

  _toPositiveInt(value, fallback = 0) {
    const parsed = Number(value);
    if (Number.isNaN(parsed) || parsed < 0) {return fallback;}
    return Math.floor(parsed);
  }

  async _backoffByRetryCount(retryCount) {
    const bounded = Math.min(this._toPositiveInt(retryCount, 0), 6);
    const delay = this.BASE_RETRY_DELAY_MS * Math.pow(2, bounded);
    await new Promise(resolve => setTimeout(resolve, delay));
  }

  _buildOfflineDedupKey(item) {
    const opId = item?.clientOpId ? String(item.clientOpId) : '';
    const entityType = item?.entity_type ? String(item.entity_type) : '';
    const entityId = item?.entity_id ? String(item.entity_id) : '';
    const operation = item?.operation ? String(item.operation) : '';

    if (opId) {return `op:${opId}`;}
    return `fallback:${entityType}:${entityId}:${operation}`;
  }

  _getPendingDuplicateItems(realm, item) {
    const key = this._buildOfflineDedupKey(item);

    if (key.startsWith('op:')) {
      const opId = key.slice(3);
      return realm.objects('OfflineQueue').filtered(
        `clientOpId == $0 AND _id != $1 AND status != "${this.SYNC_STATUS.SYNCED}"`,
        opId,
        item._id
      );
    }

    const [_, entityType, entityId, operation] = key.split(':');
    return realm.objects('OfflineQueue').filtered(
      `entity_type == $0 AND entity_id == $1 AND operation == $2 AND _id != $3 AND status != "${this.SYNC_STATUS.SYNCED}"`,
      entityType,
      entityId,
      operation,
      item._id
    );
  }

  _markDuplicatesAsSynced(realm, item) {
    const duplicates = this._getPendingDuplicateItems(realm, item);
    if (!duplicates || duplicates.length === 0) {return 0;}

    const now = new Date();
    let count = 0;
    realm.write(() => {
      for (const dup of duplicates) {
        dup.status = this.SYNC_STATUS.SYNCED;
        dup.error = 'deduplicated';
        dup.completed_at = now;
        dup.updated_at = now;
        count += 1;
      }
    });

    return count;
  }

  /**
   * 更新SyncInfo失败状态
   * @private
   */
  async _markSyncInfoFailed(id, errorMessage) {
    try {
      if (!realmService || !realmService.initialized) {
        console.warn(`Realm未初始化，无法更新SyncInfo失败状态: ${id}`);
        throw new Error(`Realm未初始化，无法更新SyncInfo失败状态: ${id}`);
      }

      const realm = await realmService.getRealm();
      if (!realm) {
        console.warn(`无法获取Realm实例，无法更新SyncInfo失败状态: ${id}`);
        throw new Error(`无法获取Realm实例，无法更新SyncInfo失败状态: ${id}`);
      }

      const target = realm.objectForPrimaryKey('SyncInfo', id);
      if (!target) {
        throw new Error(`未找到SyncInfo记录，无法更新失败状态: ${id}`);
      }

      realm.write(() => {
        target.status = this.SYNC_STATUS.FAILED;
        target.error = errorMessage || '同步失败';
        target.updated_at = new Date();
      });
    } catch (err) {
      console.error(`更新同步信息失败状态异常: ${id}`, err);
      throw err;
    }
  }

  /**
   * 更新SyncInfo成功状态
   * @private
   */
  async _markSyncInfoSynced(id) {
    try {
      if (!realmService || !realmService.initialized) {
        console.warn(`Realm未初始化，无法更新SyncInfo成功状态: ${id}`);
        throw new Error(`Realm未初始化，无法更新SyncInfo成功状态: ${id}`);
      }

      const realm = await realmService.getRealm();
      if (!realm) {
        console.warn(`无法获取Realm实例，无法更新SyncInfo成功状态: ${id}`);
        throw new Error(`无法获取Realm实例，无法更新SyncInfo成功状态: ${id}`);
      }

      const target = realm.objectForPrimaryKey('SyncInfo', id);
      if (!target) {
        throw new Error(`未找到SyncInfo记录，无法更新成功状态: ${id}`);
      }

      realm.write(() => {
        target.status = this.SYNC_STATUS.SYNCED;
        target.error = null;
        target.synced_at = new Date();
        target.completed_at = new Date();
        target.updated_at = new Date();
      });
    } catch (err) {
      console.error(`更新同步信息成功状态异常: ${id}`, err);
      throw err;
    }
  }

  /**
   * 处理同步项
   *
   * NA-SYNC-13：旧的 SyncInfo 路径把所有实体写进本地 Realm（mongoDBAdapter
   * 只是 realmService 的别名）再标记已同步，任何实体都「同步成功」但服务端
   * 收不到。现在只保留有真实 REST 的标签；其余类型显式失败，不再伪装成功。
   *
   * @param {Object} item 同步项
   * @private
   */
  async processSyncItem(item) {
    const { entity_type, operation, entity_id, data } = item;
    const type = String(entity_type || '').toLowerCase();

    if (type === 'tag') {
      await this.replayTagItem(operation, entity_id, data);
      await this._markSyncInfoSynced(item.id);
      return;
    }

    throw new Error(`SyncInfo 暂不支持真实同步的实体类型: ${entity_type}`);
  }

  /**
   * 标签离线队列重放：本地标签 _id 与服务端 UUID 不是同一套，按名称解析。
   * - create / update 无匹配：POST 创建；
   * - update 有匹配：PUT 更新；
   * - delete 或 payload.is_deleted：DELETE。
   * @private
   */
  async replayTagItem(operation, entityId, data) {
    const payload = typeof data === 'string' ? JSON.parse(data || '{}') : (data || {});
    const name = String(payload.name || '').trim();
    if (!name) {
      throw new Error('标签同步缺少名称');
    }

    const list = await apiClient.get('/notes/tags/');
    const tags = Array.isArray(list)
      ? list
      : Array.isArray(list?.data)
        ? list.data
        : [];
    const match = tags.find(tag => String(tag?.name) === name);
    const serverId = match ? match.id || match._id : null;

    // NA-ORG-11：本地 parent_id 指向本地 Tag 记录，服务端按父标签名称解析 UUID。
    const hasParentField =
      Object.prototype.hasOwnProperty.call(payload, 'parent_id') ||
      Object.prototype.hasOwnProperty.call(payload, 'parent');
    let serverParentId = null;
    const localParentId = payload.parent_id || payload.parent;
    if (hasParentField && localParentId) {
      try {
        const realm = await realmService.getRealm();
        const localParent = realm.objectForPrimaryKey('Tag', String(localParentId));
        const parentName = localParent ? String(localParent.name || '').trim() : '';
        if (parentName) {
          const parentMatch = tags.find(tag => String(tag?.name) === parentName);
          serverParentId = parentMatch ? parentMatch.id || parentMatch._id : null;
        }
      } catch (parentError) {
        console.warn('重放标签时解析父标签失败，按顶级标签同步', parentError);
      }
    }
    const parentPayload = hasParentField ? { parent: serverParentId } : {};

    if (operation === 'delete' || payload.is_deleted) {
      if (serverId) {
        await apiClient.delete(`/notes/tags/${serverId}/`);
      }
    } else if (serverId) {
      await apiClient.put(`/notes/tags/${serverId}/`, {
        name,
        color: payload.color,
        ...parentPayload,
      });
    } else {
      await apiClient.post('/notes/tags/', {
        name,
        color: payload.color,
        ...parentPayload,
      });
    }

    // 本地标签标记已上行；写失败不影响服务端结果。
    try {
      const realm = await realmService.getRealm();
      const local = realm.objectForPrimaryKey('Tag', String(entityId));
      if (local && !local.is_synced) {
        realm.write(() => {
          local.is_synced = true;
        });
      }
    } catch (error) {
      console.warn('标记本地标签已同步失败:', error?.message || error);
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
      queueLength: this.syncQueue.length,
      isOnline: networkService.isOnline(),
      autoSyncEnabled: !!this.syncInterval,
    };
  }

  /**
   * 清理同步队列
   * @returns {Promise<number>} 清理的项数量
   */
  async cleanSyncQueue() {
    try {
      let cleanedCount = 0;

      // 尝试使用Realm清理
      try {
        if (realmService && realmService.initialized) {
          const realm = await realmService.getRealm();

          if (realm) {
            // 获取7天前的日期
            const sevenDaysAgo = new Date();
            sevenDaysAgo.setDate(sevenDaysAgo.getDate() - 7);

            // 查找已同步且创建时间在7天前的项
            const oldSyncedItems = realm.objects('SyncInfo').filtered(`status = "${this.SYNC_STATUS.SYNCED}" AND created_at < $0`, sevenDaysAgo);

            if (oldSyncedItems && oldSyncedItems.length > 0) {
              cleanedCount = oldSyncedItems.length;

              realm.write(() => {
                realm.delete(oldSyncedItems);
              });

              console.log(`已从Realm清理${cleanedCount}个已同步项`);
            }
          }
        }
      } catch (realmError) {
        console.warn('使用Realm清理同步队列失败', realmError);
        throw realmError;
      }

      // 清理内存中的队列
      const initialLength = this.syncQueue.length;
      this.syncQueue = this.syncQueue.filter(item => item.status !== this.SYNC_STATUS.SYNCED);
      const memoryCleanedCount = initialLength - this.syncQueue.length;

      if (memoryCleanedCount > 0) {
        console.log(`已从内存清理${memoryCleanedCount}个已同步项`);
        cleanedCount += memoryCleanedCount;
      }

      // 重新加载同步队列
      await this.loadSyncQueue();

      return cleanedCount;
    } catch (error) {
      console.error('清理同步队列失败', error);
      throw error;
    }
  }
}

const offlineSyncService = new OfflineSyncService();

module.exports = offlineSyncService;
module.exports.default = offlineSyncService;
module.exports.offlineSyncService = offlineSyncService;
module.exports.OfflineSyncService = OfflineSyncService;
