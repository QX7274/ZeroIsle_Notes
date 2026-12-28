/**
 * 搜索索引健康检查与自动维护。
 *
 * 背景：`searchLocalNotes` 已优先走持久化 SearchIndex；若历史库/首次升级前索引为空或
 * 部分缺失，就会一直回退到 Note 扫描。本服务在应用启动后的空闲时机检查覆盖率，
 * 在节流窗口内自动触发一次全量重建（默认 24 小时最多一次，可在设置页手动重建）。
 */
import AsyncStorage from '@react-native-async-storage/async-storage';
import realmService from '../database/realmService';
import { rebuildSearchIndex } from './searchIndexRebuildService';

export const SEARCH_INDEX_MARKER_KEY = '@zeroisle/search_index_maintenance_v1';
export const SEARCH_INDEX_MAINTENANCE_VERSION = 2;
export const DEFAULT_MAINTENANCE_INTERVAL_MS = 24 * 60 * 60 * 1000;

let activeMaintenancePromise = null;

const countResults = results => {
  if (!results) {
    return null;
  }
  if (typeof results.length === 'number') {
    return results.length;
  }
  try {
    return Array.from(results).length;
  } catch (error) {
    return null;
  }
};

/**
 * 只读检查当前 SearchIndex 覆盖情况（不修改数据）。
 * @returns {{available:boolean, healthy:boolean, noteCount:number, indexedCount:number, missing:number}}
 */
export const inspectSearchIndexHealth = realm => {
  const fallback = {
    available: false,
    healthy: false,
    noteCount: 0,
    indexedCount: 0,
    missing: 0,
  };
  if (!realm || typeof realm.objects !== 'function') {
    return fallback;
  }
  try {
    const noteCollection = realm.objects('Note');
    if (!noteCollection || typeof noteCollection.filtered !== 'function') {
      return fallback;
    }
    const activeNotes = noteCollection.filtered('is_deleted == false');
    const noteCount = countResults(activeNotes);
    if (noteCount === null) {
      return fallback;
    }

    const indexCollection = realm.objects('SearchIndex');
    if (!indexCollection || typeof indexCollection.filtered !== 'function') {
      return fallback;
    }
    const activeIndexRows = indexCollection.filtered(
      'entity_type == $0 AND is_deleted == false',
      'note',
    );
    const indexedCount = countResults(activeIndexRows);
    if (indexedCount === null) {
      return fallback;
    }

    const missing = Math.max(0, noteCount - indexedCount);
    return {
      available: true,
      healthy: noteCount === 0 || indexedCount >= noteCount,
      noteCount,
      indexedCount,
      missing,
    };
  } catch (error) {
    return fallback;
  }
};

const safeReadMarker = async storage => {
  try {
    if (!storage || typeof storage.getItem !== 'function') {
      return null;
    }
    const raw = await storage.getItem(SEARCH_INDEX_MARKER_KEY);
    if (!raw) {
      return null;
    }
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') {
      return null;
    }
    if (Number(parsed.version) !== SEARCH_INDEX_MAINTENANCE_VERSION) {
      // 维护策略升级后视为过期，允许重新检查/重建。
      return null;
    }
    return parsed;
  } catch (error) {
    return null;
  }
};

const safeWriteMarker = async (storage, marker) => {
  try {
    if (storage && typeof storage.setItem === 'function') {
      await storage.setItem(SEARCH_INDEX_MARKER_KEY, JSON.stringify(marker));
    }
  } catch (error) {
    // 标记写入失败不影响重建本身。
  }
};

/** 清除节流标记（测试或用户手动重建后调用）。 */
export const resetSearchIndexMaintenanceMarker = async (
  storage = AsyncStorage,
) => {
  try {
    if (storage && typeof storage.removeItem === 'function') {
      await storage.removeItem(SEARCH_INDEX_MARKER_KEY);
      return true;
    }
    if (storage && typeof storage.setItem === 'function') {
      await storage.setItem(SEARCH_INDEX_MARKER_KEY, '');
      return true;
    }
    return false;
  } catch (error) {
    return false;
  }
};

/**
 * 确保本地搜索索引可用；必要时触发一次重建。
 *
 * 状态：`healthy`（无需处理）/ `unavailable`（Realm 或索引集合不可用）/
 * `throttled`（节流窗口内已尝试过）/ `rebuilt` / `incomplete` / `failed`。
 */
export const ensureSearchIndexHealthy = async ({
  realmProvider = () => realmService.getRealm(),
  rebuild = rebuildSearchIndex,
  storage = AsyncStorage,
  force = false,
  minIntervalMs = DEFAULT_MAINTENANCE_INTERVAL_MS,
  now = Date.now(),
} = {}) => {
  let realm = null;
  try {
    realm = await realmProvider();
  } catch (error) {
    return {
      status: 'unavailable',
      rebuilt: false,
      before: inspectSearchIndexHealth(null),
      after: inspectSearchIndexHealth(null),
      error: error?.message || 'Realm 不可用',
    };
  }

  const before = inspectSearchIndexHealth(realm);
  if (before.healthy) {
    return { status: 'healthy', rebuilt: false, before, after: before };
  }
  if (!before.available) {
    return { status: 'unavailable', rebuilt: false, before, after: before };
  }

  if (!force) {
    const marker = await safeReadMarker(storage);
    const lastAttempt = marker ? Number(marker.at) : 0;
    if (Number.isFinite(lastAttempt) && now - lastAttempt < minIntervalMs && lastAttempt > 0) {
      return { status: 'throttled', rebuilt: false, before, after: before };
    }
  }

  if (activeMaintenancePromise && !force) {
    return activeMaintenancePromise;
  }

  const run = async () => {
    await safeWriteMarker(storage, {
      at: now,
      version: SEARCH_INDEX_MAINTENANCE_VERSION,
      status: 'attempting',
      before,
    });
    try {
      const report = await rebuild({
        includeNotes: true,
        includeKnowledge: false,
        batchSize: 200,
      });
      let after = before;
      try {
        const refreshedRealm = await realmProvider();
        after = inspectSearchIndexHealth(refreshedRealm);
      } catch (error) {
        after = before;
      }
      const healthy = after.healthy;
      await safeWriteMarker(storage, {
        at: now,
        version: SEARCH_INDEX_MAINTENANCE_VERSION,
        status: healthy ? 'completed' : 'incomplete',
        noteCount: after.noteCount,
        indexedCount: after.indexedCount,
        scanned: report?.scanned,
        indexed: report?.indexed,
      });
      return {
        status: healthy ? 'rebuilt' : 'incomplete',
        rebuilt: true,
        before,
        after,
        report,
      };
    } catch (error) {
      await safeWriteMarker(storage, {
        at: now,
        version: SEARCH_INDEX_MAINTENANCE_VERSION,
        status: 'failed',
        error: error?.message || 'rebuild failed',
      });
      return {
        status: 'failed',
        rebuilt: false,
        before,
        after: before,
        error: error?.message || '搜索索引重建失败',
      };
    }
  };

  const promise = run().finally(() => {
    if (activeMaintenancePromise === promise) {
      activeMaintenancePromise = null;
    }
  });
  activeMaintenancePromise = promise;
  return promise;
};

export default {
  SEARCH_INDEX_MARKER_KEY,
  SEARCH_INDEX_MAINTENANCE_VERSION,
  DEFAULT_MAINTENANCE_INTERVAL_MS,
  inspectSearchIndexHealth,
  ensureSearchIndexHealthy,
  resetSearchIndexMaintenanceMarker,
};
