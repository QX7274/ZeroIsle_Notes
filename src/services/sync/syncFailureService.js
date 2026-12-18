/**
 * 同步失败明细读取（NA-SYNC-19）。
 *
 * 同步失败可能落在两张表：
 * - `SyncInfo`：旧同步器的队列项；
 * - `OfflineQueue`：笔记/提醒等离线操作的重放队列。
 * 两者都有 `status`、`error`、`retry_count`、`entity_type` 字段。
 * 这里统一成同一结构，按更新时间倒序返回，并按当前账号过滤，避免换号后看到上一账号的失败项。
 */

import realmService from '../database/realmService';
import { getCurrentSyncUserId, isOwnedByUser } from './syncOwner';
import { logService } from '../../utils/logService';

const ENTITY_LABELS = {
  Note: '笔记',
  Reminder: '提醒',
  Tag: '标签',
  Category: '分类',
  User: '用户',
  Setting: '设置',
};

const OPERATION_LABELS = {
  create: '新建',
  update: '更新',
  delete: '删除',
};

export const formatFailureEntity = item => {
  const type = item && item.entityType ? String(item.entityType) : '';
  return ENTITY_LABELS[type] || type || '数据';
};

export const formatFailureOperation = item => {
  const operation = item && item.operation ? String(item.operation) : '';
  return OPERATION_LABELS[operation] || operation || '同步';
};

const toFailureItem = (item, source) => ({
  id: `${source}:${item._id}`,
  source,
  entityId: item.entity_id ? String(item.entity_id) : '',
  entityType: item.entity_type ? String(item.entity_type) : '',
  operation: item.operation ? String(item.operation) : '',
  error: item.error ? String(item.error) : '未知错误',
  retryCount: Number.isFinite(Number(item.retry_count))
    ? Number(item.retry_count)
    : 0,
  updatedAt: item.updated_at ? new Date(item.updated_at).getTime() : 0,
});

/**
 * 读取当前账号的同步失败明细。
 * @param {number} limit 返回的最大条数（count 仍为总数）
 * @returns {Promise<{count: number, items: Array}>}
 */
export const loadSyncFailures = async (limit = 20) => {
  try {
    const realm = await realmService.getRealm();
    if (!realm || typeof realm.objects !== 'function') {
      return { count: 0, items: [] };
    }

    const currentUserId = await getCurrentSyncUserId();
    const collect = source => {
      const rows = realm.objects(source).filtered('status == "failed"');
      return Array.from(rows || [])
        .filter(item => isOwnedByUser(item, currentUserId))
        .map(item => toFailureItem(item, source));
    };

    const failures = [...collect('SyncInfo'), ...collect('OfflineQueue')].sort(
      (left, right) => right.updatedAt - left.updatedAt,
    );

    return {
      count: failures.length,
      items: failures.slice(0, limit),
    };
  } catch (error) {
    // 读取失败只影响失败列表展示，不能阻断同步状态主链路。
    logService.warn('读取同步失败明细失败', error);
    return { count: 0, items: [] };
  }
};

export default { loadSyncFailures };
