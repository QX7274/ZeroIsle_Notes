/**
 * 笔记协作 API（NA-EXT-03）
 *
 * 真实后端契约（backend/notes/urls.py → views/collaboration.py）：
 *   list     GET    /notes/collaborations/?note_id=<serverUuid>
 *   mine     GET    /notes/collaborations/my_collaborations/
 *   create   POST   /notes/collaborations/            body {note, user|username, permission}
 *   detail   PATCH  /notes/collaborations/{id}/       body {permission}
 *   delete   DELETE /notes/collaborations/{id}/        （服务端软删除）
 *
 * 模型口径：created_by 是笔记所有者，user 是受邀协作者；permission 取
 * read/write/admin。note 是服务端 Note UUID，本地 ObjectId 先经
 * noteUplink.toServerNoteId 确定性派生。
 */

import apiClient from './apiClient';
import unwrapResponse from './unwrapResponse';
import { toServerNoteId } from '../notes/noteUplink';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const COLLABORATION_PERMISSIONS = ['read', 'write', 'admin'];

const PERMISSION_LABELS = {
  read: '只读',
  write: '可编辑',
  admin: '管理员',
};

const resolveNoteId = noteId => {
  if (noteId === undefined || noteId === null || noteId === '') {
    return noteId;
  }
  const value = String(noteId);
  return UUID_RE.test(value) ? value : toServerNoteId(value);
};

const wrapError = error => {
  const code = error?.code || error?.response?.status || 'API_ERROR';
  const message =
    error?.response?.data?.detail ||
    error?.response?.data?.error ||
    error?.message ||
    '请求失败';
  return Object.assign(new Error(message), {code});
};

export const normalizeCollaboration = raw => {
  if (!raw || typeof raw !== 'object') {
    return null;
  }
  const permission = raw.permission || 'read';
  return {
    id: raw.id,
    noteId: raw.note,
    noteTitle: raw.note_title || '',
    userId: raw.user,
    username: raw.username || '未知用户',
    avatar: raw.user_avatar || null,
    permission,
    permissionLabel: raw.permission_display || PERMISSION_LABELS[permission] || permission,
    createdBy: raw.created_by,
    createdByUsername: raw.created_by_username || '',
    isActive: raw.is_active !== false,
  };
};

const normalizeList = payload => {
  const response = unwrapResponse(payload);
  const list = Array.isArray(response) ? response : [];
  return list.map(normalizeCollaboration).filter(Boolean);
};

/** 某条笔记的协作成员（所有者与受邀者都可见）。 */
export async function listCollaborations(noteId) {
  if (!noteId) {
    throw Object.assign(new Error('缺少笔记ID'), {code: 'MISSING_NOTE_ID'});
  }
  try {
    const response = await apiClient.get('/notes/collaborations/', {
      params: {note_id: resolveNoteId(noteId)},
    });
    return normalizeList(response);
  } catch (error) {
    throw wrapError(error);
  }
}

/** 我作为协作者参与的协作列表。 */
export async function listMyCollaborations() {
  try {
    const response = await apiClient.get('/notes/collaborations/my_collaborations/');
    return normalizeList(response);
  } catch (error) {
    throw wrapError(error);
  }
}

/**
 * 邀请协作者。
 * @param {{note:string, username?:string, userId?:string, permission?:'read'|'write'|'admin'}} payload
 */
export async function createCollaboration({note, username, userId, permission = 'read'} = {}) {
  if (!note) {
    throw Object.assign(new Error('缺少笔记ID'), {code: 'MISSING_NOTE_ID'});
  }
  const name = typeof username === 'string' ? username.trim() : '';
  if (!name && !userId) {
    throw Object.assign(new Error('请输入协作者用户名'), {code: 'MISSING_USERNAME'});
  }
  if (!COLLABORATION_PERMISSIONS.includes(permission)) {
    throw Object.assign(new Error('无效的协作权限'), {code: 'INVALID_PERMISSION'});
  }
  const body = {note: resolveNoteId(note), permission};
  if (name) {
    body.username = name;
  } else {
    body.user = userId;
  }
  try {
    const response = await apiClient.post('/notes/collaborations/', body);
    return normalizeCollaboration(unwrapResponse(response));
  } catch (error) {
    throw wrapError(error);
  }
}

/** 修改协作者权限（仅笔记所有者）。 */
export async function updateCollaboration(collaborationId, permission) {
  if (!collaborationId) {
    throw Object.assign(new Error('缺少协作ID'), {code: 'MISSING_COLLABORATION_ID'});
  }
  if (!COLLABORATION_PERMISSIONS.includes(permission)) {
    throw Object.assign(new Error('无效的协作权限'), {code: 'INVALID_PERMISSION'});
  }
  try {
    const response = await apiClient.patch(`/notes/collaborations/${collaborationId}/`, {
      permission,
    });
    return normalizeCollaboration(unwrapResponse(response));
  } catch (error) {
    throw wrapError(error);
  }
}

/** 移除协作者（仅笔记所有者，服务端软删除）。 */
export async function removeCollaboration(collaborationId) {
  if (!collaborationId) {
    throw Object.assign(new Error('缺少协作ID'), {code: 'MISSING_COLLABORATION_ID'});
  }
  try {
    const response = await apiClient.delete(`/notes/collaborations/${collaborationId}/`);
    return unwrapResponse(response);
  } catch (error) {
    throw wrapError(error);
  }
}

export default {
  listCollaborations,
  listMyCollaborations,
  createCollaboration,
  updateCollaboration,
  removeCollaboration,
  normalizeCollaboration,
  COLLABORATION_PERMISSIONS,
};
