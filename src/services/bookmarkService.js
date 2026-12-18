/**
 * 书签服务（统一入口）
 *
 * AUD-A-009：历史上有两套实现：
 * - services/notes/bookmarkService.js：AsyncStorage，字段 pageNumber/title/timestamp；
 * - services/bookmarkService.js：Realm StorageItem，字段 name/page/offsetY/createdAt。
 * 两套存储互不可见，导致「工具栏加了书签，面板看不到」。
 *
 * 现统一以 notes/bookmarkService 为唯一存储，本文件只做字段适配与旧数据迁移：
 * - name ↔ title
 * - page ↔ pageNumber
 * - offsetY ↔ position.offsetY
 */

import bookmarkService from './notes/bookmarkService';
import realmService from './database/realmService';
import notesApi from './api/notesApi';

const legacyKey = docId => `bookmarks_${docId}`;

const toPanelBookmark = bookmark => {
  const page = bookmark.pageNumber ?? bookmark.page ?? 1;
  const offsetY = bookmark.position?.offsetY ?? bookmark.offsetY ?? 0;
  const name = bookmark.title || bookmark.name || '';
  return {
    ...bookmark,
    name,
    title: name,
    page,
    pageNumber: page,
    offsetY,
    createdAt: bookmark.timestamp
      ? new Date(bookmark.timestamp).getTime()
      : bookmark.createdAt || Date.now(),
  };
};

const bookmarkSignature = bookmark =>
  `${toPanelBookmark(bookmark).name}::${toPanelBookmark(bookmark).page}::${toPanelBookmark(bookmark).offsetY}`;

/**
 * 把旧 Realm 存储中的书签迁移到统一服务，迁移后删除旧 key。
 * @param {string} docId
 */
const migrateLegacyBookmarks = async docId => {
  try {
    const realm = await realmService.getRealm();
    const items = realm.objects('StorageItem').filtered('key == $0', legacyKey(docId));
    if (!items || items.length === 0) {
      return;
    }

    let legacyList = [];
    try {
      legacyList = JSON.parse(items[0].value || '[]');
    } catch (parseError) {
      console.warn('解析旧书签数据失败，跳过迁移', parseError);
    }

    if (Array.isArray(legacyList) && legacyList.length > 0) {
      const existing = await bookmarkService.getBookmarks(docId);
      const existingSignatures = new Set(existing.map(bookmarkSignature));

      for (const item of legacyList) {
        if (!item) {
          continue;
        }
        const mapped = toPanelBookmark(item);
        if (existingSignatures.has(bookmarkSignature(mapped))) {
          continue;
        }
        const position = item.offsetY != null ? { offsetY: item.offsetY } : item.position || null;
        await bookmarkService.addBookmark(
          docId,
          mapped.page,
          position,
          mapped.name || '',
        );
      }
    }

    realm.write(() => {
      realm.delete(items[0]);
    });
  } catch (error) {
    // 迁移失败不能影响正常读取；旧数据保留，下次再试。
    console.warn('迁移旧书签失败', error);
  }
};

export function withPosition(data = {}, { page = 1, offsetY = 0 } = {}) {
  return { ...data, page, offsetY };
}

export async function getBookmarks(docId) {
  await migrateLegacyBookmarks(docId);
  const list = await bookmarkService.getBookmarks(docId);
  return (list || []).map(toPanelBookmark);
}

export async function saveBookmarks(docId, list) {
  await bookmarkService.clearBookmarks(docId);
  for (const item of list || []) {
    const mapped = toPanelBookmark(item);
    await bookmarkService.addBookmark(
      docId,
      mapped.page,
      item.offsetY != null ? { offsetY: item.offsetY } : item.position || null,
      mapped.name || '',
    );
  }
  return true;
}

export async function addBookmark(docId, data) {
  const mapped = toPanelBookmark(data || {});
  const created = await bookmarkService.addBookmark(
    docId,
    mapped.page,
    data?.offsetY != null ? { offsetY: data.offsetY } : data?.position || null,
    mapped.name || '',
    data?.color,
  );
  return toPanelBookmark(created);
}

export async function updateBookmark(docId, id, patch = {}) {
  const existing = await bookmarkService.getBookmarkById(id);
  if (!existing) {
    return null;
  }

  const updates = { ...patch };
  if (patch.name !== undefined) {
    updates.title = patch.name;
  }
  if (patch.title !== undefined) {
    updates.title = patch.title;
  }
  if (patch.page !== undefined) {
    updates.pageNumber = patch.page;
  }
  if (patch.pageNumber !== undefined) {
    updates.pageNumber = patch.pageNumber;
  }
  if (patch.offsetY !== undefined) {
    updates.position = {
      ...(existing.position || {}),
      offsetY: patch.offsetY,
    };
  }

  const updated = await bookmarkService.updateBookmark(id, updates);
  return updated ? toPanelBookmark(updated) : null;
}

export async function removeBookmark(docId, id) {
  return bookmarkService.deleteBookmark(id);
}

const toNoteBookmark = bookmark => {
  const mapped = toPanelBookmark(bookmark);
  return {
    id: mapped.id,
    name: mapped.name || '',
    page: mapped.page,
    offsetY: mapped.offsetY,
    color: mapped.color || '#FFD700',
    createdAt: mapped.createdAt,
  };
};

const parseNoteBookmarkList = raw => {
  if (raw == null || raw === '') {
    return [];
  }
  try {
    const parsed = typeof raw === 'string' ? JSON.parse(raw) : raw;
    return Array.isArray(parsed) ? parsed.filter(Boolean) : [];
  } catch (error) {
    console.warn('解析笔记书签失败', error);
    return [];
  }
};

// NA-DATA-09：删除以「墓碑」形式留在 pdfBookmarks 里，随笔记同步到其他设备。
// 墓碑保留 90 天后不再下发，避免该字段无限增长；保留期内长期离线设备仍能收到删除。
const BOOKMARK_TOMBSTONE_TTL_MS = 90 * 24 * 60 * 60 * 1000;
const BOOKMARK_TOMBSTONE_DEFAULT_COLOR = '#FFD700';

const isBookmarkTombstone = item => Boolean(item && item.deleted === true);

const toBookmarkTombstone = (item, deletedAt) => ({
  id: item.id == null ? null : item.id,
  name: item.name || item.title || '',
  page: item.page ?? item.pageNumber ?? 1,
  offsetY: item.offsetY ?? item.position?.offsetY ?? 0,
  color: item.color || BOOKMARK_TOMBSTONE_DEFAULT_COLOR,
  createdAt:
    item.createdAt ??
    (item.timestamp ? Date.parse(item.timestamp) : null),
  deleted: true,
  deletedAt: deletedAt || new Date().toISOString(),
});

const isExpiredTombstone = (item, nowMs = Date.now()) => {
  const raw = item && item.deletedAt != null ? Date.parse(item.deletedAt) : NaN;
  if (Number.isNaN(raw)) {
    // 时间戳缺失/损坏时保守保留，宁可多留一条墓碑也不丢删除语义。
    return false;
  }
  return nowMs - raw > BOOKMARK_TOMBSTONE_TTL_MS;
};

/**
 * 从笔记的 `pdfBookmarks` 字段合并书签（NA-DATA-09）。
 *
 * 下行分两类：
 * - 普通书签：补齐本地缺失项（按「名称+页码+偏移」去重）；
 * - 墓碑（`deleted: true`）：删除本地同签名书签，把其他设备的删除传播过来。
 * 读取时只处理下行；本地上行时由 `syncBookmarksToNote` 生成墓碑。
 * @returns {Promise<number>} 新增条数（删除不下发计数，只影响本地列表）
 */
export async function hydrateBookmarksFromNote(docId, noteId) {
  if (!noteId) {
    return 0;
  }
  try {
    const note = await realmService.findById('Note', String(noteId));
    if (!note) {
      return 0;
    }
    const entries = parseNoteBookmarkList(note.pdfBookmarks);
    if (entries.length === 0) {
      return 0;
    }

    const tombstones = entries.filter(isBookmarkTombstone);
    const liveEntries = entries.filter(item => !isBookmarkTombstone(item));
    const tombstoneSignatures = new Set(tombstones.map(bookmarkSignature));

    const existing = await bookmarkService.getBookmarks(docId);
    const localList = existing || [];
    for (const bookmark of localList) {
      if (!tombstoneSignatures.has(bookmarkSignature(bookmark))) {
        continue;
      }
      try {
        await bookmarkService.deleteBookmark(bookmark.id);
      } catch (deleteError) {
        // 单条删除失败不能让整次合并失败；其余书签继续处理。
        console.warn('删除已同步书签失败', deleteError);
      }
    }

    const signatures = new Set(localList.map(bookmarkSignature));
    let added = 0;
    for (const item of liveEntries) {
      const signature = bookmarkSignature(item);
      // 墓碑优先：其他设备先删除、尚未重新添加的同签名书签不再恢复。
      if (signatures.has(signature) || tombstoneSignatures.has(signature)) {
        continue;
      }
      const mapped = toPanelBookmark(item);
      await bookmarkService.addBookmark(
        docId,
        mapped.page,
        item.offsetY != null ? { offsetY: item.offsetY } : item.position || null,
        mapped.name || '',
        item.color,
      );
      signatures.add(signature);
      added += 1;
    }
    return added;
  } catch (error) {
    // 同步失败不能阻断面板读取；本地书签保持原样。
    console.warn('从笔记恢复书签失败', error);
    return 0;
  }
}

/**
 * 把当前笔记书签写回 `pdfBookmarks` 并进入同步队列（NA-DATA-09）。
 *
 * 书签没有单独的服务端模型/端点，随笔记一起上行与下发。所在设备删除的
 * 书签会写成墓碑（`deleted: true` + `deletedAt`）留在列表尾部，另一台设备
 * 打开面板时按墓碑删除本地副本，删除因此可以跨设备传播；重新添加同签名
 * 书签时墓碑被移除，以新列表为准。墓碑保留 90 天。
 *
 * 这里刻意不走 `notesApi.updateNote` 的在线 PUT：`pdfBookmarks` 不在 DRF
 * 序列化器声明里，PUT 会静默丢弃该字段，却刷新服务端 `updated_at`，随后
 * 队列重放会被判成「服务端更新」而忽略。改为写 Realm + `markNotePendingSync`，
 * 由 `/sync/notes/` 的 `$set` 真正落库（与 PDF 批注同一套机制）。
 * @returns {Promise<boolean>} 是否写入了本地笔记并完成入队
 */
export async function syncBookmarksToNote(docId, noteId) {
  if (!noteId) {
    return false;
  }
  try {
    const realm = await realmService.getRealm();
    const note =
      realm && typeof realm.objectForPrimaryKey === 'function'
        ? realm.objectForPrimaryKey('Note', String(noteId))
        : null;
    if (!note) {
      return false;
    }
    const localLive = (await bookmarkService.getBookmarks(docId)).map(
      toNoteBookmark,
    );
    const localSignatures = new Set(localLive.map(bookmarkSignature));
    const previous = parseNoteBookmarkList(note.pdfBookmarks);
    const nowIso = new Date().toISOString();
    const nowMs = Date.now();
    const tombstones = [];
    const tombstoneSignatures = new Set();

    const collectTombstone = (item, deletedAt) => {
      const signature = bookmarkSignature(item);
      if (
        !signature ||
        localSignatures.has(signature) ||
        tombstoneSignatures.has(signature)
      ) {
        // 本地仍有同签名书签：视为重新添加，删除记录让位给新书签。
        return;
      }
      if (isExpiredTombstone(item, nowMs)) {
        return;
      }
      tombstoneSignatures.add(signature);
      tombstones.push(toBookmarkTombstone(item, deletedAt));
    };

    // 先原样保留已有墓碑（含其他设备下发的），再为本设备删掉的旧书签补墓碑。
    for (const item of previous) {
      if (isBookmarkTombstone(item)) {
        collectTombstone(item, item.deletedAt || nowIso);
      }
    }
    for (const item of previous) {
      if (
        !isBookmarkTombstone(item) &&
        !localSignatures.has(bookmarkSignature(item))
      ) {
        collectTombstone(item, nowIso);
      }
    }

    const serialized = JSON.stringify([...localLive, ...tombstones]);
    const current =
      typeof note.pdfBookmarks === 'string'
        ? note.pdfBookmarks
        : JSON.stringify(note.pdfBookmarks || []);
    if (current === serialized) {
      return false;
    }
    realm.write(() => {
      note.pdfBookmarks = serialized;
    });
    await notesApi.markNotePendingSync(String(noteId), { queueKey: 'pdf_bookmarks' });
    return true;
  } catch (error) {
    console.warn('同步书签到笔记失败', error);
    return false;
  }
}
