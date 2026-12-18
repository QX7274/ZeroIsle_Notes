/**
 * 创建笔记副本（NA-HOME-19 部分）。
 *
 * 长按首页卡片此前没有「复制」入口。复制只面向正文型笔记（text/markdown/card）：
 * PDF/分页/无限画布等依赖文件或笔迹结构的类型直接拒绝，避免生成打不开的空壳副本。
 * 副本保留正文、标签、分类与颜色，但默认不公开（不复制 is_public），
 * 标题追加「（副本）」以便与原笔记区分。
 */
import { createBlankTextNote } from './textNoteService';

export const DUPLICATE_TITLE_SUFFIX = '（副本）';

const TEXT_LIKE_TYPES = new Set(['', 'text', 'markdown', 'card']);

const readType = note => {
  const raw = note && (note.type || note.noteType || note.note_type);
  return raw == null ? '' : String(raw).trim().toLowerCase();
};

/** 可复制的正文型笔记返回 text/markdown，其余返回 null。 */
export const resolveDuplicateNoteType = note => {
  const type = readType(note);
  if (!TEXT_LIKE_TYPES.has(type)) {
    return null;
  }
  return type === 'markdown' ? 'markdown' : 'text';
};

export const buildDuplicateTitle = title => {
  const base = String(title || '').trim() || '未命名笔记';
  return `${base}${DUPLICATE_TITLE_SUFFIX}`;
};

const readTags = note => {
  if (!note || !note.tags) {
    return [];
  }
  if (Array.isArray(note.tags)) {
    return note.tags.map(String);
  }
  try {
    return Array.from(note.tags).map(String);
  } catch (error) {
    return [];
  }
};

/** 生成 createBlankTextNote 所需参数；不可复制的类型返回 null。 */
export const buildDuplicatePayload = note => {
  const noteType = resolveDuplicateNoteType(note);
  if (!noteType) {
    return null;
  }
  return {
    title: buildDuplicateTitle(note.title || note.name),
    content: String(note.content || ''),
    noteType,
    tags: readTags(note),
    categoryId: note.category_id || null,
    color: note.color || null,
  };
};

/**
 * @param {Object} note 完整的本地笔记（Realm 对象或含 content 的普通对象）
 * @param {Object} [deps]
 * @param {Object} [deps.api] 注入 notesApi（测试用）
 * @returns {Promise<{id:string,title:string,note:Object}>}
 */
export const duplicateTextNote = async (note, { api } = {}) => {
  const payload = buildDuplicatePayload(note);
  if (!payload) {
    throw new Error('该类型笔记暂不支持复制');
  }
  return createBlankTextNote(payload, { api });
};

export default {
  DUPLICATE_TITLE_SUFFIX,
  resolveDuplicateNoteType,
  buildDuplicateTitle,
  buildDuplicatePayload,
  duplicateTextNote,
};
