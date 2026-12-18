/**
 * 注释离线重放的字段映射与 id 映射（NA-SYNC-14）。
 *
 * 服务端注释契约（backend/notes/serializers/annotation.py）：
 *   - `note` 必须是笔记 UUID，客户端本地笔记 id 需要先映射；
 *   - `page`、`type` 必填，`type` 只能是 text/drawing/highlight/shape；
 *   - `pathData`/`strokeWidth` 等服务端字段是 snake_case。
 * 离线队列里的注释仍是客户端 camelCase + 本地笔记 id，本模块负责转换。
 */
import { toServerNoteId } from './noteServerId';

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const ANNOTATION_TYPES = ['text', 'drawing', 'highlight', 'shape'];
export const ANNOTATION_ID_MAP_KEY = 'annotation_id_map';
const ANNOTATION_CACHE_PREFIX = 'annotations_';

export const isServerUuid = value => UUID_PATTERN.test(String(value || ''));

const rawNoteId = value => {
  if (!value) {
    return null;
  }
  if (typeof value === 'object') {
    return value.note?.id || value.note_id || value.noteId || value.note || null;
  }
  return value;
};

/** 本地笔记 id → 服务端 UUID；服务端 UUID 原样返回。 */
export const resolveAnnotationNoteServerId = value => {
  const raw = rawNoteId(value);
  if (!raw) {
    return null;
  }
  const text = String(raw);
  return isServerUuid(text) ? text : toServerNoteId(text);
};

const firstDefined = (...values) => values.find(value => value !== undefined && value !== null);

/**
 * 创建注释的服务端 payload。
 * @param {Object} annotation 客户端/离线队列里的注释对象
 * @param {string} [noteIdOverride] 队列 entity_id（batch_create 时使用）
 */
export const buildAnnotationServerPayload = (annotation, noteIdOverride) => {
  const source = annotation || {};
  const note = resolveAnnotationNoteServerId(source) || resolveAnnotationNoteServerId(noteIdOverride);
  if (!note) {
    throw new Error('注释缺少笔记 id，无法同步到服务端');
  }

  const page = Number(firstDefined(source.page, source.pageNumber));
  if (!Number.isFinite(page)) {
    throw new Error('注释缺少页码，无法同步到服务端');
  }

  const type = firstDefined(source.type, source.annotationType);
  if (!ANNOTATION_TYPES.includes(type)) {
    throw new Error(`不支持的注释类型: ${type}`);
  }

  const payload = { note, page, type };
  const content = firstDefined(source.content, source.text);
  if (content !== undefined) {
    payload.content = content;
  }
  if (source.position !== undefined) {
    payload.position = source.position;
  }
  const pathData = firstDefined(source.path_data, source.pathData);
  if (pathData !== undefined) {
    payload.path_data = pathData;
  }
  if (source.color !== undefined) {
    payload.color = source.color;
  }
  const strokeWidth = firstDefined(source.stroke_width, source.strokeWidth);
  if (strokeWidth !== undefined) {
    payload.stroke_width = strokeWidth;
  }

  return payload;
};

/**
 * 更新注释的服务端 payload。
 * 更新不需要 `note`（PATCH 走 partial），只带客户端真正改过的字段。
 */
export const buildAnnotationUpdatePayload = annotation => {
  const source = annotation || {};
  const payload = {};

  if (source.page !== undefined || source.pageNumber !== undefined) {
    payload.page = Number(firstDefined(source.page, source.pageNumber));
  }
  const type = firstDefined(source.type, source.annotationType);
  if (type !== undefined) {
    if (!ANNOTATION_TYPES.includes(type)) {
      throw new Error(`不支持的注释类型: ${type}`);
    }
    payload.type = type;
  }
  const content = firstDefined(source.content, source.text);
  if (content !== undefined) {
    payload.content = content;
  }
  if (source.position !== undefined) {
    payload.position = source.position;
  }
  const pathData = firstDefined(source.path_data, source.pathData);
  if (pathData !== undefined) {
    payload.path_data = pathData;
  }
  if (source.color !== undefined) {
    payload.color = source.color;
  }
  const strokeWidth = firstDefined(source.stroke_width, source.strokeWidth);
  if (strokeWidth !== undefined) {
    payload.stroke_width = strokeWidth;
  }

  return payload;
};

const findStorageItem = (realm, key) => {
  const results = realm.objects('StorageItem');
  if (results && typeof results.filtered === 'function') {
    // 按主键键名在 Realm 层过滤，避免 StorageItem 增长后每次全表 materialize。
    return results.filtered('key == $0', key)[0] || null;
  }
  return Array.from(results || []).find(item => item && item.key === key) || null;
};

const listAnnotationStorageItems = realm => {
  const results = realm.objects('StorageItem');
  if (results && typeof results.filtered === 'function') {
    return Array.from(results.filtered('key BEGINSWITH $0', ANNOTATION_CACHE_PREFIX))
      .filter(item => item && typeof item.key === 'string');
  }
  return Array.from(results || []).filter(
    item => item && typeof item.key === 'string' && item.key.startsWith(ANNOTATION_CACHE_PREFIX)
  );
};

/** 读取本地注释 id → 服务端 UUID 映射。 */
export const loadAnnotationIdMap = realm => {
  const item = findStorageItem(realm, ANNOTATION_ID_MAP_KEY);
  if (!item || typeof item.value !== 'string') {
    return {};
  }
  try {
    const parsed = JSON.parse(item.value);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
  } catch {
    return {};
  }
};

/** 写入本地注释 id → 服务端 UUID 映射。 */
export const saveAnnotationIdMap = (realm, idMap) => {
  realm.write(() => {
    const existing = findStorageItem(realm, ANNOTATION_ID_MAP_KEY);
    const value = JSON.stringify(idMap || {});
    if (existing) {
      existing.value = value;
      existing.updated_at = new Date();
    } else {
      realm.create('StorageItem', {
        key: ANNOTATION_ID_MAP_KEY,
        value,
        createdAt: new Date(),
        updated_at: new Date(),
      });
    }
  });
};

/**
 * 把 `annotations_<noteId>` 本地缓存里的本地注释 id 替换为服务端 id，
 * 并用服务端返回对象覆盖字段，避免同步后 UI 还拿本地 id 继续操作。
 * @param {Object} mappings {localId: {id, annotation}}
 */
export const applyAnnotationIdMappings = (realm, mappings) => {
  const entries = Object.entries(mappings || {});
  if (entries.length === 0) {
    return 0;
  }

  const items = listAnnotationStorageItems(realm);

  let updated = 0;
  realm.write(() => {
    for (const item of items) {
      if (typeof item.value !== 'string') {
        continue;
      }
      let annotations;
      try {
        annotations = JSON.parse(item.value);
      } catch {
        continue;
      }
      if (!Array.isArray(annotations)) {
        continue;
      }

      let changed = false;
      const next = annotations.map(annotation => {
        const mapping = mappings[String(annotation?.id)];
        if (!mapping) {
          return annotation;
        }
        changed = true;
        updated += 1;
        return {
          ...annotation,
          ...(mapping.annotation || {}),
          id: mapping.id,
          note_id: item.key.slice(ANNOTATION_CACHE_PREFIX.length),
        };
      });

      if (changed) {
        item.value = JSON.stringify(next);
        item.updated_at = new Date();
      }
    }
  });

  return updated;
};

/** 从所有本地注释缓存中移除指定注释。 */
export const removeAnnotationFromCache = (realm, annotationId) => {
  const targetId = String(annotationId || '');
  if (!targetId) {
    return 0;
  }

  const items = listAnnotationStorageItems(realm);

  let updated = 0;
  realm.write(() => {
    for (const item of items) {
      if (typeof item.value !== 'string') {
        continue;
      }
      let annotations;
      try {
        annotations = JSON.parse(item.value);
      } catch {
        continue;
      }
      if (!Array.isArray(annotations)) {
        continue;
      }
      const next = annotations.filter(annotation => String(annotation?.id) !== targetId);
      if (next.length !== annotations.length) {
        updated += annotations.length - next.length;
        item.value = JSON.stringify(next);
        item.updated_at = new Date();
      }
    }
  });

  return updated;
};

/**
 * create 成功后，把队列里仍引用本地注释 id 的 update/delete 改写成服务端 id。
 * 老版本队列可能已经排入了这些操作，不重写会永久 404。
 */
export const rewritePendingAnnotationQueues = (realm, localId, serverId) => {
  if (!localId || !serverId || String(localId) === String(serverId)) {
    return 0;
  }

  const targetLocalId = String(localId);
  const targetServerId = String(serverId);
  const queue = Array.from(realm.objects('OfflineQueue')).filter(item => {
    if (!item || String(item.entity_type || '').toLowerCase() !== 'annotation') {
      return false;
    }
    if (String(item.status || '') === 'synced') {
      return false;
    }
    if (String(item.entity_id || '') === targetLocalId) {
      return true;
    }
    try {
      const data = JSON.parse(item.data || '{}');
      return data && String(data.id || '') === targetLocalId;
    } catch {
      return false;
    }
  });

  if (queue.length === 0) {
    return 0;
  }

  realm.write(() => {
    for (const item of queue) {
      if (String(item.entity_id || '') === targetLocalId) {
        item.entity_id = targetServerId;
      }
      try {
        const data = JSON.parse(item.data || '{}');
        if (data && String(data.id || '') === targetLocalId) {
          data.id = targetServerId;
          item.data = JSON.stringify(data);
        }
      } catch {
        // 保留原 payload，交给后续重放报错，不静默丢弃。
      }
      item.updated_at = new Date();
    }
  });

  return queue.length;
};

/** 找到针对某个本地注释 id 仍未同步的 create 队列项。 */
export const findPendingAnnotationCreate = (realm, localId) => {
  const targetId = String(localId || '');
  if (!targetId) {
    return null;
  }

  const queue = Array.from(realm.objects('OfflineQueue')).filter(item => {
    if (!item || String(item.entity_type || '').toLowerCase() !== 'annotation') {
      return false;
    }
    if (String(item.operation || '').toLowerCase() !== 'create') {
      return false;
    }
    if (String(item.status || '') === 'synced') {
      return false;
    }
    return String(item.entity_id || '') === targetId;
  });

  return queue[0] || null;
};

/** 把旧 create 的 payload 合并为最新状态（本地 create 后又有 update）。 */
export const mergeAnnotationIntoQueueItem = (realm, queueItem, annotation) => {
  if (!queueItem || !annotation) {
    return false;
  }

  realm.write(() => {
    let data;
    try {
      data = JSON.parse(queueItem.data || '{}');
    } catch {
      data = {};
    }
    queueItem.data = JSON.stringify({ ...data, ...annotation });
    queueItem.updated_at = new Date();
  });

  return true;
};

const annotationSync = {
  ANNOTATION_TYPES,
  ANNOTATION_ID_MAP_KEY,
  isServerUuid,
  resolveAnnotationNoteServerId,
  buildAnnotationServerPayload,
  buildAnnotationUpdatePayload,
  loadAnnotationIdMap,
  saveAnnotationIdMap,
  applyAnnotationIdMappings,
  removeAnnotationFromCache,
  rewritePendingAnnotationQueues,
  findPendingAnnotationCreate,
  mergeAnnotationIntoQueueItem,
};

export default annotationSync;
