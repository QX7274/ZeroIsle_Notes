/**
 * 同步信息模式定义（SyncInfo 单一来源，RISK-SYNC-005）
 *
 * 背景：SyncInfo 曾有三份互不一致的定义：
 * - 运行时注册的 `services/database/realmModels.js` 内联版本；
 * - 本文件（字段完全不同：last_sync_time/last_sync_status/sync_type/metadata）；
 * - `models/SyncModels.js` 与 `models/SyncInfo.js` 的类 schema。
 *
 * `services/offline/offlineSyncService.js` 会在成功同步时写 `completed_at`，而运行时 schema
 * 从未声明该字段 —— 真机上会直接抛错。现在统一以本文件为唯一来源，并把 `completed_at`
 * 纳入 schema（随 SCHEMA_VERSION 21 迁移）。
 */

const SyncInfoSchema = {
  name: 'SyncInfo',
  primaryKey: '_id',
  properties: {
    _id: { type: 'string' },
    entity_id: { type: 'string', default: '' },
    entity_type: { type: 'string', default: '' },
    operation: { type: 'string', default: '' }, // create, update, delete
    data: { type: 'string', optional: true }, // JSON 字符串
    status: { type: 'string', default: 'pending' }, // pending, syncing, synced, failed
    error: { type: 'string', optional: true },
    retry_count: { type: 'int', default: 0 },
    created_at: { type: 'date', default: () => new Date() },
    updated_at: { type: 'date', default: () => new Date() },
    updatedAt: { type: 'date', optional: true },
    deviceId: { type: 'string', optional: true },
    clientOpId: { type: 'string', optional: true },
    synced_at: { type: 'date', optional: true },
    completed_at: { type: 'date', optional: true },
    priority: { type: 'int', default: 0 },
    user_id: { type: 'string', optional: true },
    device_id: { type: 'string', optional: true },
  },
};

export default SyncInfoSchema;
