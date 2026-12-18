/**
 * 笔记分享 API 服务
 *
 * 真实后端契约（backend/notes/urls.py:32 → backend/notes/views/share.py）：
 *   list     GET    /notes/shares/?note_id=<serverId>   （share.py:44 读 note_id）
 *   create   POST   /notes/shares/                       （body {note: serverId, share_type, ...}）
 *   detail   GET    /notes/shares/{id}/
 *   update   PATCH  /notes/shares/{id}/
 *   delete   DELETE /notes/shares/{id}/
 *   revoke   POST   /notes/shares/{id}/revoke/
 *
 * 序列化字段见 backend/notes/serializers/share.py:11-29：
 *   note(UUID)、share_type('link'|'email'|'user')、share_to、password、
 *   is_password_protected、expires_at、max_view_count。
 *
 * 服务端「按笔记 id」同样使用 UUID（Note.id 是 UUIDField），本地笔记 id 是 Mongo
 * ObjectId 十六进制串，故入参先经 noteUplink.toServerNoteId 确定性派生；已是 UUID 原样使用。
 *
 * 后端不存在的 reset-link / share-stats / access-logs 一律显式 reject，不硬编假路径。
 */

import apiClient from './apiClient';
import { toServerNoteId } from '../notes/noteUplink';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** 本地笔记 id → 服务端 UUID；已是 UUID 则原样返回。 */
const resolveNoteId = noteId => {
  if (noteId === undefined || noteId === null || noteId === '') {
    return noteId;
  }
  const value = String(noteId);
  return UUID_RE.test(value) ? value : toServerNoteId(value);
};

// 兼容旧前端的 access_type → 后端 share_type（share.py:97 / share.py:18 只有 link|email|user）。
const ACCESS_TYPE_TO_SHARE_TYPE = {
  link: 'link',
  public: 'link',
  password: 'link',
  specific_users: 'user',
  email: 'email',
  user: 'user',
};

/**
 * 获取笔记的分享列表
 * GET /notes/shares/?note_id=<serverId>
 * @param {string} noteId - 笔记ID（本地 ObjectId 或服务端 UUID）
 * @returns {Promise}
 */
export const getNoteShares = (noteId) => {
  return apiClient.get('/notes/shares/', {
    params: { note_id: resolveNoteId(noteId) },
  });
};

/**
 * 匿名按分享码获取分享（公开查看页/客户端只读预览）。
 * GET /notes/shares/by_code/?code=<shareCode>
 *
 * 返回二选一：
 * - 可直接访问：分享字段 + `note_detail: {id,title,content,note_type,updated_at}`
 * - 需要密码：`{share, requires_password: true}`（不含正文）
 */
export const getShareByCode = (code, { signal } = {}) => {
  if (!code) {
    return Promise.reject(new Error('缺少分享码'));
  }
  return apiClient.get('/notes/shares/by_code/', {
    params: { code: String(code) },
    signal,
  });
};

/**
 * 匿名校验分享密码，成功后返回完整分享与 `note_detail`。
 * POST /notes/shares/<shareId>/verify_password/
 */
export const verifySharePassword = (shareId, password, { signal } = {}) => {
  if (!shareId) {
    return Promise.reject(new Error('缺少分享ID'));
  }
  if (!password) {
    return Promise.reject(new Error('缺少访问密码'));
  }
  return apiClient.post(
    `/notes/shares/${shareId}/verify_password/`,
    { password: String(password) },
    { signal },
  );
};

/**
 * 创建笔记分享
 * POST /notes/shares/
 * @param {Object} shareData
 * @param {string} [shareData.note]      - 服务端/本地笔记ID（新字段）
 * @param {string} [shareData.note_id]   - 旧字段，等价 note
 * @param {'link'|'email'|'user'} [shareData.share_type] - 后端字段
 * @param {string} [shareData.access_type] - 旧字段，自动映射到 share_type
 * @param {string} [shareData.share_to]
 * @param {string} [shareData.password]
 * @param {boolean} [shareData.is_password_protected]
 * @param {string} [shareData.expires_at]
 * @param {number} [shareData.max_view_count]
 * @returns {Promise}
 */
export const createNoteShare = (shareData = {}) => {
  const rawNote = shareData.note || shareData.note_id;
  if (!rawNote) {
    return Promise.reject(new Error('创建分享缺少 note/note_id'));
  }

  const shareType =
    shareData.share_type ||
    ACCESS_TYPE_TO_SHARE_TYPE[shareData.access_type] ||
    'link';

  const body = {
    note: resolveNoteId(rawNote),
    share_type: shareType,
  };

  const shareTo =
    shareData.share_to ||
    (Array.isArray(shareData.allowed_users_emails)
      ? shareData.allowed_users_emails.join(',')
      : undefined);
  if (shareTo) {
    body.share_to = shareTo;
  }

  if (shareData.password) {
    body.password = shareData.password;
    body.is_password_protected = true;
  } else if (shareData.is_password_protected !== undefined) {
    body.is_password_protected = shareData.is_password_protected;
  }

  if (shareData.expires_at) {
    body.expires_at = shareData.expires_at;
  }
  if (shareData.max_view_count !== undefined) {
    body.max_view_count = shareData.max_view_count;
  }

  return apiClient.post('/notes/shares/', body);
};

/**
 * 更新分享设置
 * PATCH /notes/shares/{id}/
 * @param {string} shareId
 * @param {Object} updateData
 * @returns {Promise}
 */
export const updateNoteShare = (shareId, updateData = {}) => {
  const body = { ...updateData };
  if (body.access_type && !body.share_type) {
    body.share_type = ACCESS_TYPE_TO_SHARE_TYPE[body.access_type] || body.share_type;
  }
  delete body.access_type;
  if (body.note_id && !body.note) {
    body.note = resolveNoteId(body.note_id);
  }
  delete body.note_id;
  return apiClient.put(`/notes/shares/${shareId}/`, body);
};

/**
 * 删除笔记分享
 * DELETE /notes/shares/{id}/
 * @param {string} shareId
 * @returns {Promise}
 */
export const deleteNoteShare = (shareId) => {
  return apiClient.delete(`/notes/shares/${shareId}/`);
};

/**
 * 撤销分享（后端 revoke action）
 * POST /notes/shares/{id}/revoke/
 * @param {string} shareId
 * @returns {Promise}
 */
export const revokeNoteShare = (shareId) => {
  return apiClient.post(`/notes/shares/${shareId}/revoke/`);
};

/**
 * 重置分享链接（后端 reset-link action，仅 link 分享）
 * POST /notes/shares/{id}/reset-link/
 * @param {string} shareId
 * @returns {Promise}
 */
export const resetShareLink = (shareId) => {
  return apiClient.post(`/notes/shares/${shareId}/reset-link/`);
};

/**
 * 获取分享统计（后端 stats action）
 * GET /notes/shares/{id}/stats/
 * @param {string} shareId
 * @returns {Promise}
 */
export const getNoteShareStats = (shareId) => {
  return apiClient.get(`/notes/shares/${shareId}/stats/`);
};

/**
 * 获取分享访问记录（后端 access-logs action）
 * GET /notes/shares/{id}/access-logs/?page=&page_size=
 * @param {string} shareId
 * @param {Object} params
 * @returns {Promise}
 */
export const getShareAccessLogs = (shareId, params = {}) => {
  return apiClient.get(`/notes/shares/${shareId}/access-logs/`, {params});
};
