/**
 * 笔记上行同步（本地 Realm → 服务端 MongoEngine Note）
 *
 * 约束（务必保持）：
 * - 服务端 `Note.id` 是 UUIDField，而本地 `_id` 是 Mongo ObjectId 十六进制串；
 *   因此用**确定性 UUID**（对本地 id 做 SHA1 派生）作为服务端主键，保证同一条笔记
 *   每次计算出的 run id 一致，导入/版本/分享可按同一 id 访问。
 * - 不覆盖本地错误：离线或失败只记录，真正的重试由 OfflineQueue 负责。
 */
import apiClient from '../api/apiClient';
import { networkService } from '../network/networkService';
import { logService } from '../../utils/logService';
import { getNoteServerId, parseNoteMetadata, serializeNoteMetadata } from '../../utils/noteMetadata';
import realmService from '../database/realmService';
import { resolveServerTagIds } from './noteTags';
import { isServerCategoryId, resolveServerCategoryId } from './noteCategory';
import { toServerNoteId } from './noteServerId';
import { buildNoteSearchText } from '../search/noteSearchText';
import {
  ENCRYPTED_NOTE_TITLE,
  encryptNoteForServer,
  isEncryptionLocked,
} from '../security/noteEncryptionService';
import {
  NOTE_ENCRYPTION_VERSION,
  parseEnvelope,
  validateEnvelope,
} from '../security/noteEnvelope';

export { toServerNoteId };

const CONFLICT_SNAPSHOT_SUFFIX = '（服务端冲突副本）';

/** 上次下行/上行拿到的服务端 updated_at；没有则不做 If-Match。 */
const getServerUpdatedAt = note => {
  const value = parseNoteMetadata(note && note.metadata).server_updated_at;
  return typeof value === 'string' && value ? value : '';
};

/** 兼容 apiClient 直接返回笔记对象或返回 axios response 两种形态。 */
const extractServerUpdatedAt = response => {
  if (!response) {
    return '';
  }
  if (typeof response.updated_at === 'string' && response.updated_at) {
    return response.updated_at;
  }
  const payload = response.data;
  const record =
    payload && payload.data && typeof payload.data === 'object'
      ? payload.data
      : payload;
  return record && record.updated_at ? String(record.updated_at) : '';
};

/**
 * NA-SYNC-09：服务端 409 时，先把服务端版本留成本地副本，再允许本地覆盖。
 * 副本标记 is_synced，避免自动上行；标题后缀让它在一列表中可见。
 * 无法写 Realm 时返回 null，调用方必须放弃覆盖（优先保护数据）。
 */
const createServerConflictSnapshot = (realm, localNote, serverNote) => {
  if (
    !realm ||
    typeof realm.write !== 'function' ||
    typeof realm.create !== 'function' ||
    !serverNote ||
    typeof serverNote !== 'object'
  ) {
    return null;
  }
  const copyId = realmService.createObjectId();
  const now = new Date();
  const noteType = String(
    serverNote.type || serverNote.note_type || localNote.type || 'text',
  );
  const tags = Array.isArray(serverNote.tags)
    ? serverNote.tags.map(String)
    : [];
  // 结构化内容也一并保留，否则分页/画布/PDF 冲突副本会变成空壳。
  const structured = {};
  [
    'pages',
    'strokeData',
    'viewport',
    'canvasStyle',
    'noteStyle',
    'pageStyle',
    'pdfAnnotations',
    'pdfBookmarks',
  ].forEach(key => {
    if (serverNote[key] != null) {
      structured[key] =
        typeof serverNote[key] === 'string'
          ? serverNote[key]
          : JSON.stringify(serverNote[key]);
    }
  });
  [
    'pdfCurrentPage',
    'pdfTotalPages',
    'pdfScale',
    'currentPage',
    'totalPages',
  ].forEach(key => {
    if (serverNote[key] != null && Number.isFinite(Number(serverNote[key]))) {
      structured[key] = Number(serverNote[key]);
    }
  });
  ['file_name', 'file_type', 'original_file_name', 'viewer_type', 'original_type'].forEach(
    key => {
      if (serverNote[key] != null && String(serverNote[key]) !== '') {
        structured[key] = String(serverNote[key]);
      }
    },
  );
  const attachments = Array.isArray(serverNote.attachments)
    ? serverNote.attachments.map((attachment, index) => ({
        _id: attachment?._id
          ? String(attachment._id)
          : `${copyId}-attachment-${index}`,
        name: attachment?.name ? String(attachment.name) : '',
        type: attachment?.type ? String(attachment.type) : 'unknown',
        url: attachment?.url ? String(attachment.url) : null,
        local_path: attachment?.local_path ? String(attachment.local_path) : null,
        size:
          typeof attachment?.size === 'number' ? attachment.size : null,
        created_at: attachment?.created_at
          ? new Date(attachment.created_at)
          : now,
        updated_at: attachment?.updated_at
          ? new Date(attachment.updated_at)
          : now,
      }))
    : [];
  realm.write(() => {
    realm.create(
      'Note',
      {
        _id: copyId,
        title: `${String(serverNote.title || localNote.title || '未命名笔记')}${CONFLICT_SNAPSHOT_SUFFIX}`,
        content: serverNote.content != null ? String(serverNote.content) : '',
        type: noteType,
        noteType,
        tags,
        attachments,
        category_id:
          serverNote.category_id != null
            ? String(serverNote.category_id)
            : serverNote.category || null,
        is_favorite: !!serverNote.is_favorite,
        is_archived: !!serverNote.is_archived,
        is_pinned: !!serverNote.is_pinned,
        is_deleted: false,
        is_synced: true,
        created_at: now,
        updated_at: now,
        ...structured,
        metadata: serializeNoteMetadata({
          conflict_snapshot: true,
          conflict_source_id: String(localNote._id),
          server_updated_at: serverNote.updated_at || '',
        }),
      },
      'modified',
    );
  });
  return copyId;
};

/** 本地笔记 → 服务端 create/update 的 payload（只放后端确实接收的字段）。 */
export const buildServerPayload = (note, serverId, options = {}) => {
  const noteType = note.type || note.noteType || note.note_type || 'text';

  // NA-EXT-06：加密笔记只上行信封。服务端可见的 title/content 固定为占位，
  // 真实标题/正文/结构化内容/附件元数据/标签名都在 envelope 内。
  // 信封缺失或损坏时直接抛错，绝不回退成明文上行。
  if (note.is_encrypted === true) {
    const envelope = options.envelope || parseEnvelope(note.encryptedPayload);
    const validation = validateEnvelope(envelope, serverId);
    if (!validation.valid) {
      const error = new Error(
        `加密笔记缺少有效信封（${validation.reason}），拒绝明文上行`,
      );
      error.code = 'ENCRYPTED_NOTE_MISSING_ENVELOPE';
      throw error;
    }
    return {
      id: serverId,
      realm_id: String(note._id),
      title: ENCRYPTED_NOTE_TITLE,
      content: '',
      search_text: '',
      type: noteType,
      note_type: noteType,
      is_favorite: !!note.is_favorite,
      is_archived: !!note.is_archived,
      is_pinned: !!note.is_pinned,
      // 加密笔记不允许公开分享；服务端也会强制 false。
      is_public: false,
      is_encrypted: true,
      encryption_version: NOTE_ENCRYPTION_VERSION,
      encrypted_payload: envelope,
    };
  }

  const payload = {
    id: serverId,
    realm_id: String(note._id),
    title: note.title || '未命名笔记',
    content: note.content || '',
    // 服务端模型字段是 note_type；type 同时保留，兼容未升级的服务端/旧数据。
    type: noteType,
    note_type: noteType,
    is_favorite: !!note.is_favorite,
    is_archived: !!note.is_archived,
    is_pinned: !!note.is_pinned,
    // NA-EXT-06：公开状态由编辑器隐私开关写入，服务端据此允许匿名只读访问。
    is_public: !!note.is_public,
    // NA-SEARCH-12：正文 + 分页文本元素 + PDF 批注 + 附件名的聚合文本；
    // 服务端索引器在正文之外追加该字段，使跨设备搜索也能命中。
    search_text: buildNoteSearchText(note),
  };

  if (note.category_id && isServerCategoryId(String(note.category_id))) {
    // 服务端 Category.id 是 UUID；本地历史分类可能是 ObjectId，不能直接塞进 UUIDField。
    payload.category_id = String(note.category_id);
  } else {
    // NA-ORG-07：显式传 null，让「取消分类」能上行。只在本地没有可上行分类时发送，
    // 服务端据此清空；否则下次 notePull 会把旧分类又写回本地。
    payload.category_id = null;
  }

  // 文件型笔记的展示元数据：文件本体走 attachments，上传后其它设备据此识别文件名/类型。
  ['file_name', 'file_type', 'original_file_name', 'viewer_type', 'original_type'].forEach(key => {
    if (note[key] != null && String(note[key]) !== '') {
      payload[key] = String(note[key]);
    }
  });

  // 结构化内容：在线 DRF 写入会忽略未声明字段，离线队列经 /sync/notes/ 重放落库。
  // NA-DATA-09：pdfBookmarks 与 PDF 批注一起随笔记同步，供跨设备恢复书签。
  ['pages', 'strokeData', 'viewport', 'canvasStyle', 'noteStyle', 'pageStyle', 'pdfAnnotations', 'pdfBookmarks'].forEach(key => {
    if (note[key] != null) {
      payload[key] = typeof note[key] === 'string' ? note[key] : JSON.stringify(note[key]);
    }
  });
  ['pdfCurrentPage', 'pdfTotalPages', 'pdfScale', 'currentPage', 'totalPages'].forEach(key => {
    if (note[key] != null && Number.isFinite(Number(note[key]))) {
      payload[key] = Number(note[key]);
    }
  });

  if (Array.isArray(note.attachments)) {
    payload.attachments = note.attachments.map(attachment => ({
      _id: attachment?._id ? String(attachment._id) : '',
      name: attachment?.name ? String(attachment.name) : '',
      type: attachment?.type ? String(attachment.type) : 'unknown',
      url: attachment?.url ? String(attachment.url) : null,
      local_path: attachment?.local_path ? String(attachment.local_path) : null,
      size: typeof attachment?.size === 'number' ? attachment.size : null,
      created_at: attachment?.created_at ? new Date(attachment.created_at).toISOString() : null,
      updated_at: attachment?.updated_at ? new Date(attachment.updated_at).toISOString() : null,
    }));
  }

  return payload;
};

const clearSucceededQueueEntry = (realm, note) => {
  if (!realm || typeof realm.objects !== 'function' || typeof realm.write !== 'function') {
    return 0;
  }
  const noteId = note && note._id != null ? String(note._id) : '';
  const clientOpId = note && note.clientOpId != null ? String(note.clientOpId) : '';
  if (!noteId || !clientOpId) {
    return 0;
  }
  try {
    const pending = realm.objects('OfflineQueue').filtered(
      'entity_id == $0 AND clientOpId == $1 AND status == "pending"',
      noteId,
      clientOpId,
    );
    const items = Array.from(pending || []);
    if (items.length === 0) {
      return 0;
    }
    realm.write(() => {
      items.forEach(item => {
        realm.delete(item);
      });
    });
    return items.length;
  } catch (error) {
    logService.warn('清理已成功上行的离线队列项失败', error);
    return 0;
  }
};

/**
 * 把刚生成的信封写回本地笔记（NA-EXT-06）。只写加密相关字段，不改同步状态；
 * 写失败只告警：下次上行会重新生成信封。
 */
const persistEncryptedEnvelope = (realm, noteId, envelope) => {
  if (
    !realm ||
    !noteId ||
    typeof realm.write !== 'function' ||
    typeof realm.objectForPrimaryKey !== 'function'
  ) {
    return;
  }
  try {
    const target = realm.objectForPrimaryKey('Note', String(noteId));
    if (!target) {
      return;
    }
    realm.write(() => {
      target.is_encrypted = true;
      target.encryptionVersion = NOTE_ENCRYPTION_VERSION;
      target.encryptedPayload = JSON.stringify(envelope);
    });
  } catch (error) {
    logService.warn('缓存加密信封失败，下次上行将重新生成', error);
  }
};

/**
 * 上行单条笔记：优先 PUT（已存在），404 时回退 POST（首次创建）。
 * @returns {Promise<{pushed:boolean, serverId?:string, reason?:string}>}
 */
export const pushNote = async (note, realm) => {
  if (!note || !note._id) {
    return { pushed: false, reason: 'invalid_note' };
  }
  if (!networkService.isOnline()) {
    return { pushed: false, reason: 'offline' };
  }

  const existing = getNoteServerId(note);
  const serverId = existing || toServerNoteId(note._id);

  // NA-EXT-06：加密笔记每次上行都从本地明文重新加密。缓存信封只代表某一版
  // 内容，不能复用来表达后续编辑；否则服务端会永远停留在首次保存的密文。
  // 每次生成新的 DEK/nonce 并由主密钥包裹；locked 占位笔记不允许上行，
  // 避免把空标题/空正文写成新密文。
  let envelope = null;
  if (note.is_encrypted === true) {
    if (isEncryptionLocked(note)) {
      const error = new Error('加密笔记尚未解锁，拒绝用占位内容覆盖服务端密文');
      error.code = 'ENCRYPTED_NOTE_LOCKED';
      throw error;
    }
    const prepared = await encryptNoteForServer({
      note,
      serverId,
      scope: note.user_id || 'device',
    });
    envelope = prepared.encrypted_payload;
    persistEncryptedEnvelope(realm, note._id, envelope);
  }

  const payload = buildServerPayload(note, serverId, { envelope });

  // AUD-A-010：服务端 Note.tags 只接受标签 UUID，本地存的是名称。
  // 解析失败必须抛错（交给离线队列重试），不能省略 tags 后假装成功——
  // 后端在请求未显式带 tags 时会保留旧标签，但新笔记会永久缺标签。
  if (Array.isArray(note.tags)) {
    try {
      payload.tags = await resolveServerTagIds(note.tags);
    } catch (error) {
      logService.warn('解析服务端标签 ID 失败，笔记留待离线队列重试', error);
      throw error;
    }
  }

  // NA-ORG-08：本地历史分类是 ObjectId，按名称映射到服务端 UUID（必要时创建）。
  // 解析失败必须中止上行，交给离线队列重试；不能把 null 当成「用户取消分类」。
  if (note.category_id && !isServerCategoryId(String(note.category_id))) {
    payload.category_id = await resolveServerCategoryId(note.category_id);
  }

  let response;
  let conflictCopyId = null;
  const expectedUpdatedAt = getServerUpdatedAt(note);
  const requestConfig = expectedUpdatedAt
    ? { headers: { 'If-Match': `"${expectedUpdatedAt}"` } }
    : undefined;
  try {
    response = requestConfig
      ? await apiClient.put(`/notes/notes/${serverId}/`, payload, requestConfig)
      : await apiClient.put(`/notes/notes/${serverId}/`, payload);
  } catch (error) {
    const status = error && error.response && error.response.status;
    if (status === 409 && expectedUpdatedAt) {
      // NA-SYNC-09：服务端已在其他设备更新。先保留服务端副本，再用不带
      // If-Match 的请求采纳本地版本；写副本失败则不覆盖服务端，交队列重试。
      const conflictData = error.response && error.response.data;
      const serverNote = conflictData && conflictData.server_note;
      // NA-EXT-06：加密服务端版本不能像明文那样直接做本地快照——此时只有
      // 信封，没有解密后的标题/正文。宁可保留服务端版本、让队列重试，
      // 也不把「加密笔记」空壳当冲突副本写进本地。
      if (serverNote && serverNote.is_encrypted === true) {
        logService.warn('加密笔记发生并发冲突：保留服务端版本，等待重新同步');
        throw error;
      }
      conflictCopyId = createServerConflictSnapshot(realm, note, serverNote);
      if (!conflictCopyId) {
        throw error;
      }
      logService.warn(
        '笔记并发冲突：已保留服务端副本，采用本地版本继续上行',
        error,
      );
      response = await apiClient.put(`/notes/notes/${serverId}/`, payload);
    } else if (status !== 404) {
      throw error;
    } else {
      response = await apiClient.post('/notes/notes/', payload);
    }
  }

  await persistServerId(
    realm,
    note._id,
    serverId,
    extractServerUpdatedAt(response),
  );
  // NA-SYNC-12：即时上行成功后，同一 clientOpId 的 pending 队列项已无重放价值。
  // 只删 pending；syncing 项可能正被离线同步器处理，删掉会与重放竞争。
  clearSucceededQueueEntry(realm, note);
  return {
    pushed: true,
    serverId,
    conflicted: Boolean(conflictCopyId),
    conflictCopyId,
    data: response && response.data,
  };
};

/** 服务端软删除。 */
export const deleteNoteOnServer = async serverId => {
  if (!serverId || !networkService.isOnline()) {
    return { deleted: false };
  }
  await apiClient.delete(`/notes/notes/${serverId}/`);
  return { deleted: true };
};

/** 永不抛错的上行包装：失败只记日志，交给 OfflineQueue 重试。 */
export const pushNoteSafe = async (note, realm) => {
  try {
    return await pushNote(note, realm);
  } catch (error) {
    logService.warn('笔记上行失败，等待离线队列重试', error);
    return { pushed: false, reason: 'error' };
  }
};

const persistServerId = async (
  realm,
  localId,
  serverId,
  serverUpdatedAt = '',
) => {
  if (!realm || typeof realm.write !== 'function') {
    return;
  }
  try {
    const target = realm.objectForPrimaryKey
      ? realm.objectForPrimaryKey('Note', localId)
      : null;
    if (!target) {
      return;
    }
    realm.write(() => {
      const metadata = {
        ...parseNoteMetadata(target.metadata),
        server_id: serverId,
      };
      if (serverUpdatedAt) {
        metadata.server_updated_at = serverUpdatedAt;
      }
      target.metadata = serializeNoteMetadata(metadata);
      target.is_synced = true;
    });
  } catch (error) {
    logService.warn('回写 server_id 失败', error);
  }
};

export default { toServerNoteId, buildServerPayload, pushNote, deleteNoteOnServer, pushNoteSafe };
