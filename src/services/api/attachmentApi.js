/**
 * 笔记附件 API（NA-DATA-02）
 *
 * 后端契约（backend/notes/views/attachment.py）：
 * - 列表：GET    /notes/attachments/?note_id=<服务端笔记 UUID>（DRF 分页，`{count,results}`）
 * - 删除：DELETE /notes/attachments/<attachment UUID>/
 * - 下载：GET    /notes/attachments/<attachment UUID>/download/（需要 Bearer）
 *
 * 本地 Note.attachments 是 Realm 里的普通对象数组；服务端列表是权威数据，
 * 但本地尚未上传的记录不能被一次刷新抹掉（离线导入/离线插图）。
 */
import RNFS from 'react-native-fs';
import apiClient from './apiClient';
import { unwrapResponse } from './unwrapResponse';
import realmService from '../database/realmService';
import { networkService } from '../network/networkService';
import tokenService from '../auth/tokenService';
import { getNoteServerId } from '../../utils/noteMetadata';
import {
  normalizeAttachmentResponse,
  buildAttachmentRecord,
} from '../notes/attachmentSync';

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const isServerId = value => UUID_RE.test(String(value || ''));

const resolveRealmNote = async noteId => {
  const realm = await realmService.getRealm();
  if (!realm || typeof realm.objectForPrimaryKey !== 'function') {
    return { realm, note: null };
  }
  return {
    realm,
    note: realm.objectForPrimaryKey('Note', String(noteId)) || null,
  };
};

const resolveServerNoteId = note => {
  if (!note) {
    return null;
  }
  const existing = getNoteServerId(note);
  return isServerId(existing) ? String(existing) : null;
};

const toPlainAttachments = note =>
  Array.from(note?.attachments || []).map(item => ({ ...item }));

const extractList = payload => {
  if (Array.isArray(payload)) {
    return payload;
  }
  if (payload && Array.isArray(payload.results)) {
    return payload.results;
  }
  if (payload && Array.isArray(payload.data)) {
    return payload.data;
  }
  return [];
};

const sanitizeFileName = name =>
  String(name || 'attachment')
    .replace(/[\\/:*?"<>|]/g, '_')
    .replace(/^\.+/, '_');

const getAuthHeaders = async () => {
  try {
    const tokenData = await tokenService.getAccessToken();
    if (tokenData && tokenData.token) {
      return { Authorization: `Bearer ${tokenData.token}` };
    }
  } catch (error) {
    console.warn('[attachmentApi] 读取访问令牌失败:', error);
  }
  return {};
};

/** 只读本地附件（不联网），供附件面板先渲染本地数据。 */
export const getLocalNoteAttachments = async noteId => {
  const { note } = await resolveRealmNote(noteId);
  if (!note) {
    throw new Error('笔记不存在');
  }
  return toPlainAttachments(note);
};

/**
 * 拉取服务端附件列表，合并进本地 Note.attachments。
 * - 服务端记录覆盖同 id 的本地记录，保留 local_path；
 * - 本地尚未上传（非 UUID id）的记录保留；
 * - 离线或笔记没有服务端 id 时只返回本地记录。
 */
export const fetchNoteAttachments = async noteId => {
  const { realm, note } = await resolveRealmNote(noteId);
  if (!note) {
    throw new Error('笔记不存在');
  }

  const local = toPlainAttachments(note);
  const serverNoteId = resolveServerNoteId(note);
  if (!serverNoteId || !networkService.isOnline()) {
    return { success: true, offline: true, attachments: local };
  }

  const response = unwrapResponse(
    await apiClient.get('/notes/attachments/', {
      params: { note_id: serverNoteId, page_size: 100 },
    }),
  );
  const remote = extractList(response);
  if (remote.length === 0) {
    // 服务端明确没有附件：只保留本地尚未上传的记录，删掉服务端已不存在的旧记录。
    const pendingLocal = local.filter(item => !isServerId(item?._id));
    if (realm && typeof realm.write === 'function') {
      realm.write(() => {
        note.attachments = pendingLocal;
      });
    }
    return { success: true, offline: false, attachments: pendingLocal };
  }

  const localById = new Map(local.map(item => [String(item?._id), item]));
  const mergedRemote = remote.map(raw => {
    const normalized = normalizeAttachmentResponse(raw);
    const normalizedId =
      normalized.attachment?.id ?? normalized.attachment?._id ?? null;
    const existing = localById.get(String(normalizedId));
    return buildAttachmentRecord(normalized, {
      localUri: existing?.local_path || null,
    });
  });
  const remoteIds = new Set(mergedRemote.map(item => String(item._id)));
  const pendingLocal = local.filter(
    item => !remoteIds.has(String(item?._id)) && !isServerId(item?._id),
  );
  const merged = [...mergedRemote, ...pendingLocal];

  if (realm && typeof realm.write === 'function') {
    realm.write(() => {
      note.attachments = merged;
    });
  }

  return { success: true, offline: false, attachments: merged };
};

/**
 * 删除附件。
 * - 有服务端 id 且在线：先调 DELETE，成功后从本地移除并入队笔记更新；
 * - 纯本地附件（非 UUID id，或笔记尚未上行）：只删本地；
 * - 离线且是服务端附件：抛错，不做「本地已删、服务端还在」的伪成功。
 */
export const deleteNoteAttachment = async (noteId, attachmentId) => {
  const { realm, note } = await resolveRealmNote(noteId);
  if (!note) {
    throw new Error('笔记不存在');
  }
  const target = Array.from(note.attachments || []).find(
    item => String(item?._id) === String(attachmentId),
  );
  if (!target) {
    throw new Error('附件不存在');
  }

  const needsServerDelete = isServerId(target._id);
  if (needsServerDelete) {
    if (!networkService.isOnline()) {
      throw new Error('离线状态无法删除服务端附件');
    }
    await apiClient.delete(`/notes/attachments/${target._id}/`);
  }

  if (realm && typeof realm.write === 'function') {
    realm.write(() => {
      note.attachments = Array.from(note.attachments || []).filter(
        item => String(item?._id) !== String(attachmentId),
      );
    });
  }

  // 让附件数组随笔记队列重放，服务端不会再把已删除记录补回来。
  if (needsServerDelete) {
    try {
      const notesApi = require('./notesApi').default;
      await notesApi.markNotePendingSync(noteId);
    } catch (error) {
      console.warn('[attachmentApi] 标记附件变更待同步失败:', error);
    }
  }

  return { success: true };
};

/**
 * 下载附件到本地缓存目录，返回可交给 FileViewer 的 file:// 路径。
 * 已有 local_path 且文件存在时直接复用。
 */
export const downloadNoteAttachment = async (noteId, attachmentId) => {
  const { realm, note } = await resolveRealmNote(noteId);
  if (!note) {
    throw new Error('笔记不存在');
  }
  const target = Array.from(note.attachments || []).find(
    item => String(item?._id) === String(attachmentId),
  );
  if (!target) {
    throw new Error('附件不存在');
  }

  if (target.local_path) {
    try {
      const exists = await RNFS.exists(target.local_path);
      if (exists) {
        return { path: target.local_path, name: target.name };
      }
    } catch (error) {
      console.warn('[attachmentApi] 检查本地附件失败:', error);
    }
  }

  if (!isServerId(target._id)) {
    throw new Error('附件尚未上传，无法下载');
  }
  if (!networkService.isOnline()) {
    throw new Error('离线状态无法下载附件');
  }

  const dir = `${RNFS.DocumentDirectoryPath}/attachments`;
  try {
    const dirExists = await RNFS.exists(dir);
    if (!dirExists) {
      await RNFS.mkdir(dir);
    }
  } catch (error) {
    console.warn('[attachmentApi] 创建附件目录失败:', error);
  }

  const fileName = `${target._id}_${sanitizeFileName(target.name)}`;
  const toFile = `${dir}/${fileName}`;
  const headers = await getAuthHeaders();
  const result = await RNFS.downloadFile({
    fromUrl: `${apiClient.defaults.baseURL}/notes/attachments/${target._id}/download/`,
    toFile,
    headers,
  }).promise;
  if (!result || result.statusCode !== 200) {
    throw new Error(`附件下载失败（${result?.statusCode || 'unknown'}）`);
  }

  if (realm && typeof realm.write === 'function') {
    realm.write(() => {
      const current = Array.from(note.attachments || []).find(
        item => String(item?._id) === String(attachmentId),
      );
      if (current) {
        current.local_path = toFile;
      }
    });
  }

  return { path: toFile, name: target.name };
};

export default {
  getLocalNoteAttachments,
  fetchNoteAttachments,
  deleteNoteAttachment,
  downloadNoteAttachment,
};
