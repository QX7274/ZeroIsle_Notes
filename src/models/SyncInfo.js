/**
 * 同步信息模型 - Realm 版本
 *
 * RISK-SYNC-005：schema 单一来源。
 * 运行时真正注册的 SyncInfo 定义在 `src/schemas/syncInfoSchema.js`
 * （由 `services/database/realmModels.js` 引入并注册）。本类此前自带一份字段不一致的
 * schema（有 last_sync_attempt/version/conflict_resolution，却缺 synced_at/completed_at），
 * 与运行时口径分叉。现在直接复用同一份 schema，只保留 Realm.Object 类方法与查询助手。
 */

import Realm from 'realm';
import SyncInfoSchema from '../schemas/syncInfoSchema';
const { materializePage } = require('./utils/queryPagination');

const STATUS = {
  PENDING: 'pending',
  SYNCING: 'syncing',
  SYNCED: 'synced',
  FAILED: 'failed',
  CONFLICT: 'conflict',
};

class SyncInfo extends Realm.Object {
  static schema = SyncInfoSchema;

  /**
   * 转换为 JSON（data 字段按 JSON 解析）
   */
  toJSON() {
    let data = {};
    try {
      data = this.data ? JSON.parse(this.data) : {};
    } catch (e) {
      data = {};
    }

    return {
      _id: this._id,
      id: this._id,
      entity_id: this.entity_id,
      entity_type: this.entity_type,
      user_id: this.user_id,
      status: this.status,
      operation: this.operation,
      data,
      error: this.error,
      retry_count: this.retry_count,
      created_at: this.created_at,
      updated_at: this.updated_at,
      device_id: this.device_id,
      deviceId: this.deviceId,
      clientOpId: this.clientOpId,
      synced_at: this.synced_at,
      completed_at: this.completed_at,
      priority: this.priority,
    };
  }

  /**
   * 更新状态
   * @param {Realm} realm Realm实例
   * @param {string} status 状态
   * @param {string|null} error 错误信息
   */
  updateStatus(realm, status, error = null) {
    realm.write(() => {
      this.status = status;
      this.error = error;
      this.updated_at = new Date();

      if (status === STATUS.FAILED) {
        this.retry_count += 1;
      }

      if (status === STATUS.SYNCED) {
        this.synced_at = new Date();
        this.completed_at = new Date();
      }
    });

    return this;
  }

  markAsSynced(realm) {
    return this.updateStatus(realm, STATUS.SYNCED);
  }

  markAsFailed(realm, error) {
    return this.updateStatus(realm, STATUS.FAILED, error);
  }

  markAsConflict(realm) {
    return this.updateStatus(realm, STATUS.CONFLICT);
  }

  /**
   * 解决冲突：把状态重置为 pending 并写入解决后的数据。
   * 注意：canonical schema 不保留 conflict_resolution 字段，解决策略由调用方自行记录。
   */
  resolveConflict(realm, resolution, data = null) {
    realm.write(() => {
      if (data) {
        this.data = JSON.stringify(data);
      }
      this.status = STATUS.PENDING;
      this.error = resolution ? `resolved:${resolution}` : this.error;
      this.updated_at = new Date();
    });

    return this;
  }

  updateData(realm, data) {
    realm.write(() => {
      this.data = JSON.stringify(data);
      this.updated_at = new Date();
    });

    return this;
  }

  updateOperation(realm, operation) {
    realm.write(() => {
      this.operation = operation;
      this.updated_at = new Date();
    });

    return this;
  }

  updatePriority(realm, priority) {
    realm.write(() => {
      this.priority = priority;
      this.updated_at = new Date();
    });

    return this;
  }

  static findById(realm, id) {
    return realm.objectForPrimaryKey('SyncInfo', id);
  }

  static findByEntity(realm, entityId, entityType) {
    return realm.objects('SyncInfo')
      .filtered('entity_id == $0 AND entity_type == $1', entityId, entityType)[0];
  }

  /**
   * 查找用户的同步信息（分页只物化当前页）
   */
  static findByUser(realm, userId, options = {}) {
    const { status = null, entity_type = null } = options;

    const conditions = ['user_id == $0'];
    const params = [userId];

    if (status) {
      conditions.push(`status == $${params.length}`);
      params.push(status);
    }

    if (entity_type) {
      conditions.push(`entity_type == $${params.length}`);
      params.push(entity_type);
    }

    let results = realm.objects('SyncInfo').filtered(conditions.join(' AND '), ...params);

    if (options.sort) {
      const sortField = Object.keys(options.sort)[0];
      const sortOrder = options.sort[sortField] === -1;
      results = results.sorted(sortField, sortOrder);
    } else {
      results = results.sorted('created_at', true);
    }

    if (options.skip !== undefined || options.limit !== undefined) {
      results = materializePage(results, {
        skip: options.skip || 0,
        limit: options.limit || 100,
      });
    }

    return results;
  }

  static findPending(realm, userId, options = {}) {
    return SyncInfo.findByUser(realm, userId, { ...options, status: STATUS.PENDING });
  }

  static findFailed(realm, userId, options = {}) {
    return SyncInfo.findByUser(realm, userId, { ...options, status: STATUS.FAILED });
  }

  static findSynced(realm, userId, options = {}) {
    return SyncInfo.findByUser(realm, userId, { ...options, status: STATUS.SYNCED });
  }

  static findConflicts(realm, userId, options = {}) {
    return SyncInfo.findByUser(realm, userId, { ...options, status: STATUS.CONFLICT });
  }

  /**
   * 创建或更新同步信息（canonical 字段）
   */
  static createOrUpdate(realm, data) {
    const { entity_id, entity_type, user_id, operation, syncData } = data;

    if (!entity_id || !entity_type || !user_id || !operation) {
      throw new Error('缺少必要的同步信息');
    }

    const existingInfo = this.findByEntity(realm, entity_id, entity_type);
    const now = new Date();

    if (existingInfo) {
      realm.write(() => {
        existingInfo.operation = operation;
        existingInfo.data = syncData ? JSON.stringify(syncData) : existingInfo.data;
        existingInfo.status = STATUS.PENDING;
        existingInfo.updated_at = now;

        if (data.priority !== undefined) {
          existingInfo.priority = data.priority;
        }
        if (data.device_id) {
          existingInfo.device_id = data.device_id;
        }
      });

      return existingInfo;
    }

    let newInfo;
    realm.write(() => {
      newInfo = realm.create('SyncInfo', {
        _id: new Realm.BSON.ObjectId().toHexString(),
        entity_id,
        entity_type,
        user_id,
        operation,
        data: JSON.stringify(syncData || {}),
        status: STATUS.PENDING,
        device_id: data.device_id || null,
        priority: data.priority || 0,
        created_at: now,
        updated_at: now,
      });
    });

    return newInfo;
  }

  static updateStatusBatch(realm, ids, status) {
    const now = new Date();
    realm.write(() => {
      ids.forEach(id => {
        const syncInfo = realm.objectForPrimaryKey('SyncInfo', id);
        if (syncInfo) {
          syncInfo.status = status;
          syncInfo.updated_at = now;

          if (status === STATUS.FAILED) {
            syncInfo.retry_count += 1;
          }
          if (status === STATUS.SYNCED) {
            syncInfo.synced_at = now;
            syncInfo.completed_at = now;
          }
        }
      });
    });

    return ids.length;
  }

  static cleanupSynced(realm, userId, olderThan = 7) {
    const date = new Date();
    date.setDate(date.getDate() - olderThan);

    const syncInfoToDelete = realm.objects('SyncInfo')
      .filtered('user_id == $0 AND status == $1 AND updated_at < $2', userId, STATUS.SYNCED, date);

    const count = syncInfoToDelete.length;

    realm.write(() => {
      realm.delete(syncInfoToDelete);
    });

    return count;
  }
}

export default SyncInfo;
export { STATUS as SYNC_INFO_STATUS };
