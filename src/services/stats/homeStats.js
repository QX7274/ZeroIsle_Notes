/**
 * 首页统计（NA-HOME-23）。
 *
 * 首页此前没有任何汇总：用户看不到本地共有多少篇笔记、占多少空间、
 * 还有多少操作待在线上行。这里集中查询当前用户的未删除笔记与
 * OfflineQueue 的 pending 项，并给出可读的体积文案。
 *
 * 体积是「标题 + 正文」的 UTF-8 字节数估算，不是 Realm 文件真实大小：
 * 列表 summary 不读正文，只有这里为统计做一次全表扫描，失败时静默返回 null，
 * 不阻塞首页渲染。
 */

import realmService from '../database/realmService';
import { resolveLocalOwnerId } from '../offline/getNotes';
import { isOwnedByUser } from '../sync/syncOwner';

const NOTE_SCHEMA = 'Note';
const OFFLINE_QUEUE_SCHEMA = 'OfflineQueue';
const LOCAL_NOTES_QUERY = 'is_deleted = false';
const PENDING_QUEUE_QUERY = 'status = "pending"';

/**
 * 计算字符串的 UTF-8 字节数（React Native 没有 Buffer）。
 * @param {*} value
 * @returns {number}
 */
export const countUtf8Bytes = value => {
  if (value === null || value === undefined) {
    return 0;
  }
  const text = String(value);
  let bytes = 0;
  for (let index = 0; index < text.length; index += 1) {
    const code = text.charCodeAt(index);
    if (code < 0x80) {
      bytes += 1;
    } else if (code < 0x800) {
      bytes += 2;
    } else if (code >= 0xd800 && code <= 0xdbff && index + 1 < text.length) {
      // 代理对：一个补充平面字符占 4 字节，跳过低位代理。
      bytes += 4;
      index += 1;
    } else {
      bytes += 3;
    }
  }
  return bytes;
};

/**
 * 把字节数格式化为首页可读文案。
 * @param {number} bytes
 * @returns {string}
 */
export const formatStorageSize = bytes => {
  const value = Number(bytes);
  if (!Number.isFinite(value) || value <= 0) {
    return '0 KB';
  }
  if (value < 1024) {
    return `${Math.round(value)} B`;
  }
  if (value < 1024 * 1024) {
    return `${(value / 1024).toFixed(1)} KB`;
  }
  return `${(value / 1024 / 1024).toFixed(1)} MB`;
};

/**
 * 从已打开的 Realm 中汇总统计（同步、纯读取，便于单测）。
 *
 * @param {Realm} realm
 * @param {string|null} userId 当前用户；为空时按 isOwnedByUser 的兼容口径包含无主数据
 * @returns {{noteCount: number, storageBytes: number, storageLabel: string, pendingCount: number}}
 */
export const collectHomeStats = (realm, userId) => {
  let noteCount = 0;
  let storageBytes = 0;
  let pendingCount = 0;

  const notes = realm.objects(NOTE_SCHEMA).filtered(LOCAL_NOTES_QUERY);
  for (const note of notes) {
    if (!isOwnedByUser(note, userId)) {
      continue;
    }
    noteCount += 1;
    storageBytes += countUtf8Bytes(note.title) + countUtf8Bytes(note.content);
  }

  const queue = realm.objects(OFFLINE_QUEUE_SCHEMA).filtered(PENDING_QUEUE_QUERY);
  for (const item of queue) {
    if (isOwnedByUser(item, userId)) {
      pendingCount += 1;
    }
  }

  return {
    noteCount,
    storageBytes,
    storageLabel: formatStorageSize(storageBytes),
    pendingCount,
  };
};

/**
 * 打开 Realm 并汇总首页统计；任何异常都返回 null，不打断首页。
 * @returns {Promise<Object|null>}
 */
export const loadHomeStats = async () => {
  try {
    const [realm, userId] = await Promise.all([
      realmService.getRealm(),
      resolveLocalOwnerId(),
    ]);
    return collectHomeStats(realm, userId);
  } catch (error) {
    console.warn('[homeStats] 统计失败，保持首页可用:', error);
    return null;
  }
};

export default { loadHomeStats, collectHomeStats, countUtf8Bytes, formatStorageSize };
