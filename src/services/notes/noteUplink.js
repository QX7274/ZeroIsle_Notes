/**
 * 笔记上行同步（本地 Realm → 服务端 MongoEngine Note）
 *
 * 约束（务必保持）：
 * - 服务端 `Note.id` 是 UUIDField，而本地 `_id` 是 Mongo ObjectId 十六进制串；
 *   因此用**确定性 UUID**（对本地 id 做 SHA1 派生）作为服务端主键，保证同一条笔记
 *   每次计算出的 run id 一致，导入/版本/分享可按同一 id 访问。
 * - 不覆盖本地错误：离线或失败只记录，真正的重试由 OfflineQueue 负责。
 */
import CryptoJS from 'crypto-js';
import apiClient from '../api/apiClient';
import { networkService } from '../network/networkService';
import { logService } from '../../utils/logService';
import { getNoteServerId, parseNoteMetadata, serializeNoteMetadata } from '../../utils/noteMetadata';

/** 由本地笔记 id 派生确定性的 UUID（v5 形式），幂等。 */
export const toServerNoteId = localId => {
  const hex = CryptoJS.SHA1(`zeroisle:note:${String(localId)}`).toString();
  const chars = hex.slice(0, 32).split('');
  chars[12] = '5';
  chars[16] = ((parseInt(chars[16], 16) & 0x3) | 0x8).toString(16);
  const h = chars.join('');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20, 32)}`;
};

/** 本地笔记 → 服务端 create/update 的 payload（只放后端确实接收的字段）。 */
export const buildServerPayload = (note, serverId) => ({
  id: serverId,
  realm_id: String(note._id),
  title: note.title || '未命名笔记',
  content: note.content || '',
  is_favorite: !!note.is_favorite,
});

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
  const payload = buildServerPayload(note, serverId);

  let response;
  try {
    response = await apiClient.put(`/notes/notes/${serverId}/`, payload);
  } catch (error) {
    const status = error && error.response && error.response.status;
    if (status !== 404) {
      throw error;
    }
    response = await apiClient.post('/notes/notes/', payload);
  }

  await persistServerId(realm, note._id, serverId);
  return { pushed: true, serverId, data: response && response.data };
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

const persistServerId = async (realm, localId, serverId) => {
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
      target.metadata = serializeNoteMetadata({ ...parseNoteMetadata(target.metadata), server_id: serverId });
      target.is_synced = true;
    });
  } catch (error) {
    logService.warn('回写 server_id 失败', error);
  }
};

export default { toServerNoteId, buildServerPayload, pushNote, deleteNoteOnServer, pushNoteSafe };
