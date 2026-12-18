/**
 * 笔记加密的高层编排（NA-EXT-06）。
 *
 * - 明文 → 信封：收集服务端会拒绝保存的敏感字段（标题/正文/结构化内容/
 *   附件元数据/标签名），整体加密成一个 envelope；
 * - 信封 → 明文：下行时用主密钥解开，把字段合并回服务端条目；
 * - 解不开时返回 locked 占位，不伪造空正文，也不清空本地已有明文。
 *
 * 当前没有 UI 入口，功能未开放；本服务只作为同步链路与测试的地基。
 */

import { logService } from '../../utils/logService';
import {
  NOTE_ENCRYPTION_VERSION,
  openEnvelope,
  parseEnvelope,
  sealEnvelope,
  validateEnvelope,
} from './noteEnvelope';
import { getMasterKeyBase64, normalizeEncryptionScope } from './noteKeyService';

export const ENCRYPTED_NOTE_TITLE = '加密笔记';

const STRUCTURED_TEXT_FIELDS = [
  'pages',
  'strokeData',
  'viewport',
  'canvasStyle',
  'noteStyle',
  'pageStyle',
  'pdfAnnotations',
  'pdfBookmarks',
  'cardStyle',
  'cardData',
  'audioFiles',
  'pdfText',
];

const STRUCTURED_NUMBER_FIELDS = [
  'pdfCurrentPage',
  'pdfTotalPages',
  'pdfScale',
  'currentPage',
  'totalPages',
  'word_count',
];

const FILE_META_FIELDS = [
  'file_name',
  'file_type',
  'original_file_name',
  'viewer_type',
  'original_type',
];

const DECRYPTED_NOTE_FIELDS = [
  'title',
  'content',
  'type',
  'note_type',
  'tags',
  'attachments',
  ...STRUCTURED_TEXT_FIELDS,
  ...STRUCTURED_NUMBER_FIELDS,
  ...FILE_META_FIELDS,
];

const toIsoOrNull = value => {
  if (value == null || value === '') {
    return null;
  }
  if (value instanceof Date) {
    return Number.isNaN(value.getTime()) ? null : value.toISOString();
  }
  return String(value);
};

const sanitizeAttachments = attachments => {
  if (!Array.isArray(attachments)) {
    return [];
  }
  return attachments.map(attachment => ({
    _id: attachment && attachment._id != null ? String(attachment._id) : '',
    name: attachment && attachment.name != null ? String(attachment.name) : '',
    type: attachment && attachment.type != null ? String(attachment.type) : 'unknown',
    url: attachment && attachment.url != null ? String(attachment.url) : null,
    local_path:
      attachment && attachment.local_path != null
        ? String(attachment.local_path)
        : null,
    size:
      attachment && Number.isFinite(Number(attachment.size))
        ? Number(attachment.size)
        : null,
    created_at: toIsoOrNull(attachment && attachment.created_at),
    updated_at: toIsoOrNull(attachment && attachment.updated_at),
  }));
};

/** 收集需要放进密文的字段；服务端可见的只有路由/时间/公开状态等元数据。 */
export const buildEncryptedNotePayload = note => {
  const source = note && typeof note === 'object' ? note : {};
  const payload = {
    title: source.title != null ? String(source.title) : '',
    content: source.content != null ? String(source.content) : '',
    type: String(source.type || source.noteType || source.note_type || 'text'),
    tags: Array.isArray(source.tags) ? source.tags.map(String) : [],
    attachments: sanitizeAttachments(source.attachments),
  };

  STRUCTURED_TEXT_FIELDS.forEach(key => {
    if (source[key] != null && source[key] !== '') {
      payload[key] =
        typeof source[key] === 'string' ? source[key] : JSON.stringify(source[key]);
    }
  });
  STRUCTURED_NUMBER_FIELDS.forEach(key => {
    if (source[key] != null && Number.isFinite(Number(source[key]))) {
      payload[key] = Number(source[key]);
    }
  });
  FILE_META_FIELDS.forEach(key => {
    if (source[key] != null && String(source[key]) !== '') {
      payload[key] = String(source[key]);
    }
  });
  return payload;
};

export const resolveEncryptionScope = (item, fallback = 'device') => {
  if (item && item.user != null) {
    if (typeof item.user === 'object' && item.user.id != null) {
      return normalizeEncryptionScope(item.user.id);
    }
    if (typeof item.user === 'string' || typeof item.user === 'number') {
      return normalizeEncryptionScope(item.user);
    }
  }
  if (item && item.user_id != null) {
    return normalizeEncryptionScope(item.user_id);
  }
  return normalizeEncryptionScope(fallback);
};

/**
 * 把本地笔记加密成服务端可接收的字段。
 * @param {{note:Object, serverId:string, scope?:string}} params
 */
export const encryptNoteForServer = async ({ note, serverId, scope = 'device' }) => {
  const masterKeyBase64 = await getMasterKeyBase64(scope);
  const envelope = await sealEnvelope({
    noteId: serverId,
    payload: buildEncryptedNotePayload(note),
    masterKeyBase64,
  });
  return {
    is_encrypted: true,
    encryption_version: NOTE_ENCRYPTION_VERSION,
    encrypted_payload: envelope,
  };
};

/** 本地已缓存的信封是否可复用（结构有效且绑定同一笔记）。 */
export const hasUsableEnvelope = (note, serverId) => {
  const envelope = parseEnvelope(note && note.encryptedPayload);
  return validateEnvelope(envelope, serverId).valid;
};

/** 下行解密失败后落库的占位笔记不允许再次上行，避免用空内容覆盖密文。 */
export const isEncryptionLocked = note => {
  if (!note || note.metadata == null) {
    return false;
  }
  let metadata = note.metadata;
  if (typeof metadata === 'string') {
    try {
      metadata = JSON.parse(metadata);
    } catch (error) {
      return false;
    }
  }
  return !!(metadata && metadata.encryption_locked);
};

/**
 * 下行解密：成功返回合并了明文字段的服务端条目；失败返回 locked 占位。
 * 不因解密失败抛错中断整页同步。
 */
export const decryptServerNote = async (item, fallbackScope = 'device') => {
  if (!item || item.is_encrypted !== true) {
    return item;
  }
  const noteId = item._id != null ? String(item._id) : '';
  const envelope = item.encrypted_payload;
  const validation = validateEnvelope(envelope, noteId);
  if (!validation.valid) {
    logService.warn('加密笔记信封无效，保留占位内容', {
      reason: validation.reason,
    });
    return {
      ...item,
      title: ENCRYPTED_NOTE_TITLE,
      content: '',
      __encryptedLocked: true,
      __encryptionError: validation.reason,
    };
  }

  try {
    const masterKeyBase64 = await getMasterKeyBase64(
      resolveEncryptionScope(item, fallbackScope),
    );
    const payload = await openEnvelope({
      envelope,
      noteId,
      masterKeyBase64,
    });
    const merged = { ...item };
    DECRYPTED_NOTE_FIELDS.forEach(key => {
      if (payload[key] !== undefined) {
        merged[key] = payload[key];
      }
    });
    merged.__decryptedEncryptedNote = true;
    return merged;
  } catch (error) {
    logService.warn('加密笔记解锁失败，保留密文并显示占位', {
      code: (error && error.code) || 'DECRYPT_FAILED',
    });
    return {
      ...item,
      title: ENCRYPTED_NOTE_TITLE,
      content: '',
      __encryptedLocked: true,
      __encryptionError: (error && error.code) || 'DECRYPT_FAILED',
    };
  }
};

export default {
  ENCRYPTED_NOTE_TITLE,
  buildEncryptedNotePayload,
  decryptServerNote,
  encryptNoteForServer,
  hasUsableEnvelope,
  isEncryptionLocked,
  resolveEncryptionScope,
};
