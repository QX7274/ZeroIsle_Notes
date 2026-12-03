/**
 * 笔记下行同步（服务端 MongoEngine Note → 本地 Realm）
 *
 * 与 noteUplink 对称：上行用「确定性 UUID / metadata.server_id」，
 * 下行把服务端 UUID 直接作为本地 `_id`，并写入 `metadata.server_id`，
 * 保证同一条笔记在两端身份一致、后续上行不会重复创建。
 *
 * 冲突口径（保守，避免覆盖用户刚写的内容）：
 * - 本地存在未完成的 OfflineQueue 操作 → 跳过；
 * - 本地 `is_synced === false`（有未上行修改）→ 跳过；
 * - 其余情况以服务端为准。
 */
import apiClient from '../api/apiClient';
import { networkService } from '../network/networkService';
import { logService } from '../../utils/logService';
import { parseNoteMetadata, serializeNoteMetadata } from '../../utils/noteMetadata';

export const DEFAULT_PAGE_LIMIT = 100;
export const DEFAULT_MAX_PAGES = 50;

const parseDate = (value, fallback) => {
  if (value instanceof Date && !Number.isNaN(value.getTime())) {
    return value;
  }
  if (typeof value === 'string' || typeof value === 'number') {
    const parsed = new Date(value);
    if (!Number.isNaN(parsed.getTime())) {
      return parsed;
    }
  }
  return fallback;
};

/** 服务端条目 → 本地可写入字段（纯函数，便于测试）。 */
export const mapServerNote = (item, existing, now = new Date()) => {
  const serverId = String(item._id);
  const metadata = {
    ...parseNoteMetadata(existing && existing.metadata),
    server_id: serverId,
  };
  if (item.realm_id) {
    metadata.realm_id = String(item.realm_id);
  }

  const mapped = {
    title: item.title != null ? String(item.title) : (existing && existing.title) || '',
    content: item.content != null ? String(item.content) : (existing && existing.content) || '',
    is_favorite:
      item.is_favorite !== undefined
        ? !!item.is_favorite
        : !!(existing && existing.is_favorite),
    is_synced: true,
    updated_at: parseDate(item.updated_at, (existing && existing.updated_at) || now),
    created_at: (existing && existing.created_at) || parseDate(item.created_at, now),
    metadata: serializeNoteMetadata(metadata),
  };

  if (item.type != null) {
    mapped.type = String(item.type);
  } else if (existing && existing.type) {
    mapped.type = existing.type;
  }

  if (item.user != null) {
    mapped.user_id = String(item.user);
  } else if (existing && existing.user_id) {
    mapped.user_id = existing.user_id;
  }

  return mapped;
};

/**
 * 分页拉取当前用户的全部笔记并落库。
 *
 * @param {Object} options
 * @param {Object} options.realmService  Realm 服务（注入便于测试）
 * @param {string|null} options.cursor   上次的 next_cursor
 * @param {number} options.limit         每页条数
 * @param {number} options.maxPages      安全上限，防止游标异常导致死循环
 * @param {(serverId:string, existing:Object|null) => boolean} options.isPending
 *        本地是否存在未完成操作；命中则跳过该条
 * @returns {Promise<{success:boolean, pulled:number, skipped:number, failed:number,
 *   nextCursor:string|null, pages:number, error?:string, errors?:Array}>}
 */
export const pullNotes = async ({
  realmService,
  cursor = null,
  limit = DEFAULT_PAGE_LIMIT,
  maxPages = DEFAULT_MAX_PAGES,
  isPending = () => false,
} = {}) => {
  if (!realmService) {
    return {
      success: false,
      pulled: 0,
      skipped: 0,
      failed: 0,
      nextCursor: cursor,
      pages: 0,
      error: 'missing_realm_service',
    };
  }

  if (!networkService.isOnline()) {
    return {
      success: false,
      pulled: 0,
      skipped: 0,
      failed: 0,
      nextCursor: cursor,
      pages: 0,
      error: 'offline',
    };
  }

  const localNotes = await realmService.find('Note', {});
  const localByServerId = new Map();
  for (const note of localNotes) {
    const serverId = note && parseNoteMetadata(note.metadata).server_id;
    if (serverId) {
      localByServerId.set(String(serverId), note);
    }
  }

  let nextCursor = cursor || null;
  let pulled = 0;
  let skipped = 0;
  let failed = 0;
  let pages = 0;
  const errors = [];

  while (pages < maxPages) {
    const params = { limit };
    if (nextCursor) {
      params.cursor = nextCursor;
    }

    let response;
    try {
      response = await apiClient.get('/sync/notes/', { params });
    } catch (error) {
      return {
        success: false,
        pulled,
        skipped,
        failed,
        nextCursor,
        pages,
        error: (error && error.message) || 'pull_failed',
        errors,
      };
    }

    if (!response || response.success === false) {
      return {
        success: false,
        pulled,
        skipped,
        failed,
        nextCursor,
        pages,
        error: (response && response.error) || 'pull_failed',
        errors: errors.concat((response && response.errors) || []),
      };
    }

    const items = (response.data && response.data.items) || [];
    pages += 1;

    for (const item of items) {
      const serverId = item && item._id != null ? String(item._id) : '';
      if (!serverId) {
        failed += 1;
        errors.push({ reason: 'missing_id' });
        continue;
      }

      const existing = localByServerId.get(serverId) || null;
      try {
        if (isPending(serverId, existing)) {
          skipped += 1;
          continue;
        }
        if (existing && existing.is_synced === false) {
          skipped += 1;
          continue;
        }
        if (item.is_deleted === true) {
          if (existing) {
            await realmService.update('Note', existing._id, {
              is_deleted: true,
              is_synced: true,
              updated_at: parseDate(item.updated_at, new Date()),
            });
          }
          skipped += 1;
          continue;
        }

        const mapped = mapServerNote(item, existing);
        if (existing) {
          await realmService.update('Note', existing._id, mapped);
        } else {
          await realmService.create('Note', { _id: serverId, ...mapped });
        }
        pulled += 1;
      } catch (itemError) {
        failed += 1;
        errors.push({ server_id: serverId, reason: (itemError && itemError.message) || 'write_failed' });
        logService.error('写入下行笔记失败', itemError);
      }
    }

    const pageNextCursor = response.data && response.data.next_cursor;
    if (!pageNextCursor || items.length < limit) {
      nextCursor = pageNextCursor || null;
      break;
    }
    nextCursor = pageNextCursor;
  }

  return {
    success: failed === 0,
    pulled,
    skipped,
    failed,
    nextCursor,
    pages,
    errors,
  };
};
