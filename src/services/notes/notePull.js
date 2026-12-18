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
import { getServerTagNameMap } from './noteTags';
import { decryptServerNote } from '../security/noteEncryptionService';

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

// NA-SEARCH-16：下行写入 Note 后同步 SearchIndex，否则手动同步下来的笔记
// 在下次全量重建索引前离线搜不到。索引失败只告警，不阻断同步。
const upsertPulledNoteIndex = (realm, noteId) => {
  if (!realm || !noteId) {
    return;
  }
  try {
    const note =
      typeof realm.objectForPrimaryKey === 'function'
        ? realm.objectForPrimaryKey('Note', noteId)
        : null;
    if (!note) {
      return;
    }
    const { upsertNoteIndexSafe } = require('../search/noteIndexService');
    upsertNoteIndexSafe(realm, note);
  } catch (error) {
    logService.warn('更新下行笔记搜索索引失败，留待全量重建', error);
  }
};

const removePulledNoteIndex = (realm, noteId) => {
  if (!realm || !noteId) {
    return;
  }
  try {
    const { removeNoteIndexSafe } = require('../search/noteIndexService');
    removeNoteIndexSafe(realm, noteId);
  } catch (error) {
    logService.warn('移除下行笔记搜索索引失败', error);
  }
};

/** 服务端条目 → 本地可写入字段（纯函数，便于测试）。 */
export const mapServerNote = (item, existing, now = new Date(), tagNameById = null) => {
  const serverId = String(item._id);
  const metadata = {
    ...parseNoteMetadata(existing && existing.metadata),
    server_id: serverId,
  };
  if (item.realm_id) {
    metadata.realm_id = String(item.realm_id);
  }
  // NA-SYNC-09：记录服务端版本时间，在线 PUT 时作为 If-Match。
  // 只有服务端确实返回合法时间才写，避免把本地时钟伪造成版本号。
  if (item.updated_at != null) {
    const serverUpdatedAt = parseDate(item.updated_at, null);
    if (serverUpdatedAt) {
      metadata.server_updated_at = serverUpdatedAt.toISOString();
    }
  }
  // NA-EXT-06：本设备解不开的服务端加密笔记只落占位；标记到 metadata，
  // 供列表/编辑器显示「已加密，当前设备无法解锁」，而不是空的普通笔记。
  if (item.__encryptedLocked === true) {
    metadata.encryption_locked = true;
    metadata.encryption_error = item.__encryptionError || 'DECRYPT_FAILED';
  } else {
    delete metadata.encryption_locked;
    delete metadata.encryption_error;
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

  // NA-EXT-06：加密标记与信封随笔记落库；解不开时保留本地已有明文，
  // 避免一次下行把用户上次能看的内容清成空串。
  if (item.is_encrypted !== undefined) {
    mapped.is_encrypted = !!item.is_encrypted;
  }
  if (item.encryption_version != null) {
    const version = Number(item.encryption_version);
    if (Number.isFinite(version)) {
      mapped.encryptionVersion = version;
    }
  }
  if (item.encrypted_payload != null) {
    mapped.encryptedPayload =
      typeof item.encrypted_payload === 'string'
        ? item.encrypted_payload
        : JSON.stringify(item.encrypted_payload);
  }
  if (item.__encryptedLocked === true && existing) {
    mapped.title = existing.title || mapped.title;
    mapped.content = existing.content || mapped.content;
  }

  const serverType = item.note_type != null ? item.note_type : item.type;
  if (serverType != null) {
    mapped.type = String(serverType);
    mapped.noteType = String(serverType);
  } else if (existing && existing.type) {
    mapped.type = existing.type;
    mapped.noteType = existing.noteType || existing.type;
  }

  const serverCategoryId =
    item.category_id != null
      ? item.category_id
      : (typeof item.category === 'string'
        ? item.category
        : item.category && item.category.id);
  if (serverCategoryId != null && serverCategoryId !== '') {
    mapped.category_id = String(serverCategoryId);
  }

  if (item.color != null) {
    mapped.color = String(item.color);
  }

  if (Array.isArray(item.attachments)) {
    mapped.attachments = item.attachments.map((attachment, index) => ({
      _id: attachment?._id
        ? String(attachment._id)
        : `${serverId}-attachment-${index}`,
      name: attachment?.name ? String(attachment.name) : '',
      type: attachment?.type ? String(attachment.type) : 'unknown',
      url: attachment?.url != null ? String(attachment.url) : null,
      local_path:
        attachment?.local_path != null ? String(attachment.local_path) : null,
      size:
        attachment?.size != null && Number.isFinite(Number(attachment.size))
          ? Number(attachment.size)
          : null,
      created_at: parseDate(attachment?.created_at, now),
      updated_at: parseDate(attachment?.updated_at, now),
    }));
  }

  // 分页/画布/PDF 的结构化数据：Realm 这些字段是 JSON 字符串。
  // NA-DATA-09：pdfBookmarks 与 PDF 批注一起下发，供跨设备恢复书签。
  ['pages', 'strokeData', 'viewport', 'canvasStyle', 'pdfAnnotations', 'pdfBookmarks'].forEach(
    key => {
      const value = item[key];
      if (value == null) {
        return;
      }
      mapped[key] = typeof value === 'string' ? value : JSON.stringify(value);
    },
  );

  ['pdfCurrentPage', 'pdfTotalPages', 'pdfScale'].forEach(key => {
    if (item[key] != null) {
      const value = Number(item[key]);
      if (Number.isFinite(value)) {
        mapped[key] = value;
      }
    }
  });

  // 文件型笔记的展示元数据（文件本体在 attachments 里，由附件 UI 下载）。
  ['file_name', 'file_type', 'original_file_name', 'viewer_type', 'original_type'].forEach(
    key => {
      if (item[key] != null && String(item[key]) !== '') {
        mapped[key] = String(item[key]);
      }
    },
  );

  ['currentPage', 'totalPages'].forEach(key => {
    if (item[key] != null) {
      const value = Number(item[key]);
      if (Number.isFinite(value)) {
        mapped[key] = value;
      }
    }
  });

  ['noteStyle', 'pageStyle'].forEach(key => {
    if (item[key] != null) {
      mapped[key] = String(item[key]);
    }
  });

  ['is_archived', 'is_pinned', 'is_public'].forEach(key => {
    if (item[key] !== undefined) {
      mapped[key] = !!item[key];
    }
  });

  if (item.user != null) {
    mapped.user_id = String(item.user);
  } else if (existing && existing.user_id) {
    mapped.user_id = existing.user_id;
  }

  // AUD-A-010：服务端 tags 是标签 UUID 列表，本地按名称展示。
  // - 空数组表示服务端明确没有标签 → 清空本地；
  // - 目录可用时把 UUID 翻译成名称（未知 ID 视为已删除）；
  // - 目录不可用时保留本地名称，绝不把 UUID 写进 UI。
  if (Array.isArray(item.tags)) {
    if (item.tags.length === 0) {
      mapped.tags = [];
    } else if (tagNameById) {
      mapped.tags = item.tags
        .map(tag => tagNameById.get(String(tag)))
        .filter(name => name != null)
        .map(String);
    } else if (existing && Array.isArray(existing.tags)) {
      mapped.tags = Array.from(existing.tags);
    }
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

  // 搜索索引需要真实 Realm 实例；注入的测试替身没有 getRealm 时自动跳过。
  let indexRealm = null;
  try {
    indexRealm = typeof realmService.getRealm === 'function'
      ? await realmService.getRealm()
      : null;
  } catch (realmError) {
    indexRealm = null;
  }

  const localNotes = await realmService.find('Note', {});
  const localByServerId = new Map();
  for (const note of localNotes) {
    const serverId = note && parseNoteMetadata(note.metadata).server_id;
    if (serverId) {
      localByServerId.set(String(serverId), note);
    }
  }

  // 标签目录按需拉取一次（仅当本页确实有带标签的笔记）。
  let tagNameById = null;
  let tagCatalogLoaded = false;
  const ensureTagNameMap = async () => {
    if (tagCatalogLoaded) {
      return tagNameById;
    }
    tagCatalogLoaded = true;
    try {
      tagNameById = await getServerTagNameMap();
    } catch (error) {
      logService.warn('拉取标签目录失败，下行笔记保留本地标签名称', error);
      tagNameById = null;
    }
    return tagNameById;
  };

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
            removePulledNoteIndex(indexRealm, existing._id);
          }
          skipped += 1;
          continue;
        }

        const needTagMap = Array.isArray(item.tags) && item.tags.length > 0;
        // NA-EXT-06：加密笔记先解锁再映射；解不开时 decryptServerNote 返回
        // locked 占位，不抛错中断整页同步，也不会把密文当正文展示。
        const sourceItem =
          item.is_encrypted === true
            ? await decryptServerNote(item, item.user || 'device')
            : item;
        const mapped = mapServerNote(
          sourceItem,
          existing,
          new Date(),
          needTagMap ? await ensureTagNameMap() : null,
        );
        if (existing) {
          await realmService.update('Note', existing._id, mapped);
          upsertPulledNoteIndex(indexRealm, existing._id);
        } else {
          await realmService.create('Note', { _id: serverId, ...mapped });
          upsertPulledNoteIndex(indexRealm, serverId);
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
