/**
 * 双向链接查询服务（Realm 侧封装）。
 *
 * 纯解析逻辑在 `src/utils/wikiLinks.js`；这里只负责从 Realm 取候选笔记并映射，
 * 方便 NoteEditor 与后续链接面板、搜索操作符共用同一口径。
 */

import {
  extractWikiTargets,
  findIncomingWikiLinks,
  normalizeWikiTitle,
} from '../../utils/wikiLinks';

const toId = note => {
  if (!note) {
    return null;
  }
  const raw =
    note._id !== undefined && note._id !== null
      ? note._id
      : note.id !== undefined && note.id !== null
        ? note.id
        : null;
  return raw === null ? null : String(raw);
};

const getNoteCollection = realm => {
  if (!realm || typeof realm.objects !== 'function') {
    return null;
  }
  try {
    return realm.objects('Note');
  } catch (error) {
    return null;
  }
};

/**
 * 按标题查找未删除笔记（精确优先，其次大小写不敏感）。
 * Realm 查询失败时返回 null，不阻断编辑器渲染。
 */
export const findNoteByTitle = (realm, title) => {
  const trimmed = String(title === null || title === undefined ? '' : title).trim();
  if (!trimmed) {
    return null;
  }
  const collection = getNoteCollection(realm);
  if (!collection || typeof collection.filtered !== 'function') {
    return null;
  }
  const exactQueries = [
    ['title == $0 AND is_deleted == false', trimmed],
    ['title ==[c] $0 AND is_deleted == false', trimmed],
  ];
  for (let i = 0; i < exactQueries.length; i += 1) {
    try {
      const result = collection.filtered(exactQueries[i][0], exactQueries[i][1]);
      if (result && result[0]) {
        return result[0];
      }
    } catch (error) {
      // 某些 mock/精简 Realm 不支持 ==[c] 或该谓词，继续尝试下一种。
    }
  }
  return null;
};

/**
 * 找出链接到指定标题的反链。
 * 先用 Realm 原生 `CONTAINS[c]` 限定候选（`[[标题` 前缀可覆盖别名/锚点写法），
 * 再用共享解析器做精确口径复核（排除代码块伪链接、标题前缀误匹配等）。
 *
 * @returns {Array<{note:Object, noteId:string, occurrences:Array, context:string}>}
 */
export const loadIncomingLinks = (realm, title, options = {}) => {
  const trimmed = String(title === null || title === undefined ? '' : title).trim();
  if (!trimmed) {
    return [];
  }
  const collection = getNoteCollection(realm);
  if (!collection || typeof collection.filtered !== 'function') {
    return [];
  }
  let candidates = [];
  try {
    const result = collection.filtered('content CONTAINS[c] $0', `[[${trimmed}`);
    candidates = result ? Array.from(result) : [];
  } catch (error) {
    candidates = [];
  }
  const { excludeId } = options;
  return findIncomingWikiLinks(candidates, trimmed, {
    excludeId: excludeId === undefined || excludeId === null ? undefined : String(excludeId),
  });
};

/**
 * 解析正文出链并映射到现有笔记；未命中的进入 unresolved。
 * @returns {{links: Array<Object>, unresolved: Array<Object>}}
 */
export const loadOutgoingLinks = (realm, content) => {
  const targets = extractWikiTargets(content);
  if (targets.length === 0) {
    return { links: [], unresolved: [] };
  }
  const links = [];
  const unresolved = [];
  targets.forEach(item => {
    const note = findNoteByTitle(realm, item.target);
    let resolvedNote = null;
    if (note) {
      resolvedNote = {
        _id: toId(note),
        title: note.title || item.target,
        content: note.content || '',
      };
    }
    const entry = { ...item, note: resolvedNote };
    links.push(entry);
    if (!resolvedNote) {
      unresolved.push(entry);
    }
  });
  return { links, unresolved };
};

/** 判断两个标题是否指向同一篇笔记（供 UI 高亮当前笔记自链接）。 */
export const isSameWikiTitle = (a, b) =>
  Boolean(normalizeWikiTitle(a)) && normalizeWikiTitle(a) === normalizeWikiTitle(b);

export default {
  findNoteByTitle,
  loadIncomingLinks,
  loadOutgoingLinks,
  isSameWikiTitle,
};
