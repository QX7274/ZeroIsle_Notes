/**
 * 笔记上行保障（分享 / 提醒等需要服务端 Note UUID 的功能共用）。
 *
 * 后端创建分享、从笔记创建提醒都按服务端 UUID 查 `Note`，本地新笔记或
 * 离线修改可能还没上行，直接调用必然 404。这里统一：
 * 1. 已同步且已有 server_id：直接放行，不额外 PUT；
 * 2. 未同步/没有 server_id：调用 `pushNoteSafe` 尝试上行；
 * 3. 离线或上行失败：返回明确原因，由 UI 提示，不继续调用依赖服务端笔记的接口。
 */
import realmService from '../database/realmService';
import { getNoteServerId } from '../../utils/noteMetadata';
import { pushNoteSafe } from './noteUplink';

export const ensureNoteUploaded = async noteId => {
  let realm;
  try {
    realm = await realmService.getRealm();
  } catch (error) {
    return { ok: false, reason: 'realm_unavailable' };
  }

  const note =
    realm && typeof realm.objectForPrimaryKey === 'function'
      ? realm.objectForPrimaryKey('Note', String(noteId))
      : null;
  if (!note) {
    return { ok: false, reason: 'not_found' };
  }

  const existing = getNoteServerId(note);
  if (note.is_synced && existing) {
    return { ok: true, serverId: String(existing), alreadySynced: true };
  }

  const result = await pushNoteSafe(note, realm);
  if (result?.pushed) {
    return { ok: true, serverId: result.serverId || existing || null };
  }
  return { ok: false, reason: result?.reason || 'push_failed' };
};

export default {ensureNoteUploaded};
