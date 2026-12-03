/**
 * 笔记同步服务（已废弃 / DEPRECATED）
 *
 * 历史实现把 `mongoDBService`（MongoDBAdapter，实际写入的是本地 Realm）当作“服务器”来
 * 读写，即 `findOne/updateOne/insertOne/find` 全部落到本地 Realm：从不向后端发起任何请求，
 * 却返回 `{ success: true }` —— 属于典型的“假成功”。
 *
 * 事实上的同步链路是：
 * - 全量/多资源同步：`src/services/sync/syncService.js`（走 `/sync/notes/`、`/sync/data/` 等接口）
 * - 单条笔记上行：`src/services/notes/noteUplink.js`（确定性 UUID + PUT/404→POST + 回写 server_id）
 *
 * 本模块已无任何线上消费者（仅被 `src/services/notes/index.js` 桶文件再导出，而该桶本身无人 import）。
 * 为避免“死代码假成功”，这里把它收敛为**显式废弃桩**：
 * - `syncNotes` 委托 `noteUplink.pushNote` 逐条上行，失败如实上报，绝不伪造 `success:true`；
 * - `pullNotes` 直接 reject，指向真正的同步服务；
 * - 任何本地 id 都不会被当成服务端 id，也不会被随机 UUID 替换（沿用 noteUplink 的确定性派生）。
 *
 * 若今后仍有调用方，请迁移到 `noteUplink` 或 `src/services/sync/syncService.js`。
 */
import realmService from '../database/realmService';
import { networkService } from '../network/networkService';
import { pushNote } from './noteUplink';
import { logService } from '../../utils/logService';

class SyncService {
  constructor() {
    this.initialized = false;
    this.initializationPromise = null;
    this.isSyncing = false;
    this.lastSyncTime = null;
  }

  /** 初始化：只确保本地 Realm 就绪（本模块不再触碰 mongodb 适配器）。 */
  async initialize() {
    if (this.initialized) {return Promise.resolve();}
    if (this.initializationPromise) {return this.initializationPromise;}

    this.initializationPromise = (async () => {
      try {
        await realmService.initialize();
        this.initialized = true;
        logService.info('笔记上行同步服务初始化成功（deprecated shim）');
      } catch (error) {
        logService.error('笔记上行同步服务初始化失败', error);
        throw error;
      }
    })();

    return this.initializationPromise;
  }

  /**
   * 将本地未同步笔记逐条上行。
   *
   * 语义变化：不再“写本地再假装写服务器”。每条笔记交给 `noteUplink.pushNote`
   * （确定性 UUID + PUT/404→POST + 回写 metadata.server_id）。
   *
   * @returns {Promise<Object>} 含真实计数与逐条结果的同步结果。
   *          只要存在失败，`success` 即为 false，且 `details[i].error` 保留真实错误。
   */
  async syncNotes() {
    if (this.isSyncing) {
      throw new Error('同步已在进行中');
    }
    if (!networkService.isOnline()) {
      throw new Error('离线模式无法同步');
    }

    await this.initialize();
    this.isSyncing = true;

    try {
      const realm = await realmService.getRealm();
      const results = realm
        .objects('Note')
        .filtered('is_synced = false AND is_deleted = false');

      // 先同步快照为普通对象，避免等待网络时长期持有 Realm 托管对象。
      const snapshots = [];
      for (let i = 0; i < results.length; i++) {
        const note = results[i];
        snapshots.push({
          _id: note._id,
          title: note.title,
          content: note.content,
          is_favorite: note.is_favorite,
          metadata: note.metadata ? { ...note.metadata } : undefined,
        });
      }

      if (snapshots.length === 0) {
        this.lastSyncTime = new Date();
        return {
          success: true,
          message: '没有需要同步的笔记',
          syncedCount: 0,
          failedCount: 0,
          details: [],
        };
      }

      const details = [];
      for (const snapshot of snapshots) {
        try {
          const res = await pushNote(snapshot, realm);
          details.push({ noteId: String(snapshot._id), ...res });
        } catch (error) {
          logService.error(`同步笔记(ID: ${snapshot._id})失败`, error);
          details.push({
            noteId: String(snapshot._id),
            pushed: false,
            reason: 'error',
            error,
          });
        }
      }

      const syncedCount = details.filter(item => item.pushed).length;
      const failedCount = details.length - syncedCount;

      this.lastSyncTime = new Date();

      // 绝不无条件 success:true —— 有失败即如实暴露。
      return {
        success: failedCount === 0,
        message: `同步完成: ${syncedCount}个成功, ${failedCount}个失败`,
        syncedCount,
        failedCount,
        details,
      };
    } finally {
      this.isSyncing = false;
    }
  }

  /**
   * @deprecated 本模块不访问后端，无法真正拉取。请使用 `src/services/sync/syncService.js`。
   * 显式 reject，避免“从本地 Realm 拉取后返回 success:true”的假成功。
   */
  async pullNotes() {
    throw new Error(
      'notes/syncService.pullNotes 已废弃：本模块不会访问后端。请使用 src/services/sync/syncService.js 进行真实同步。'
    );
  }

  /**
   * 获取同步状态
   * @returns {Object} 同步状态
   */
  getSyncStatus() {
    return {
      isSyncing: this.isSyncing,
      lastSyncTime: this.lastSyncTime,
      isOnline: networkService.isOnline(),
    };
  }
}

const syncService = new SyncService();

module.exports = syncService;
module.exports.default = syncService;
module.exports.syncService = syncService;
module.exports.SyncService = SyncService;
