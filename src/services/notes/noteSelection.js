/**
 * 首页笔记多选（批量操作）的纯函数。
 *
 * 选择集统一用 `Set<string>` 保存 id；占位项（网格补位）与无 id 的脏数据不可选。
 */

export const getNoteIdentity = note => {
  if (!note || note.__placeholder) {
    return null;
  }
  const id = note._id != null ? note._id : note.id;
  if (id == null || id === '') {
    return null;
  }
  return String(id);
};

export const toggleSelectedId = (selectedIds, noteId) => {
  const next = new Set(selectedIds || []);
  if (noteId == null || noteId === '') {
    return next;
  }
  const id = String(noteId);
  if (next.has(id)) {
    next.delete(id);
  } else {
    next.add(id);
  }
  return next;
};

export const collectSelectableIds = notes => {
  const ids = new Set();
  (Array.isArray(notes) ? notes : []).forEach(note => {
    const id = getNoteIdentity(note);
    if (id) {
      ids.add(id);
    }
  });
  return ids;
};

export const selectAllIds = notes => collectSelectableIds(notes);

/**
 * 首尾连选（NA-HOME-13）：按当前列表顺序取 anchor→target 之间的全部 id。
 * 任一端不在当前列表中（例如尚未加载的跨页项）时返回空集合，由调用方决定是否只选中目标。
 * @param {Array} notes 当前已加载列表
 * @param {string} anchorId 起点 id
 * @param {string} targetId 终点 id
 * @returns {Set<string>}
 */
export const selectRangeIds = (notes, anchorId, targetId) => {
  const list = Array.isArray(notes) ? notes : [];
  const ids = list
    .map(note => getNoteIdentity(note))
    .filter(id => id != null && id !== '');
  const start = ids.indexOf(String(anchorId));
  const end = ids.indexOf(String(targetId));
  if (start < 0 || end < 0) {
    return new Set();
  }
  const [from, to] = start <= end ? [start, end] : [end, start];
  return new Set(ids.slice(from, to + 1));
};

/** 数据源变化后，剔除已经不在当前列表中的选择。 */
export const pruneSelectedIds = (selectedIds, notes) => {
  const visible = collectSelectableIds(notes);
  const next = new Set();
  (selectedIds || new Set()).forEach(id => {
    const normalized = String(id);
    if (visible.has(normalized)) {
      next.add(normalized);
    }
  });
  return next;
};

export const listSelectedIds = selectedIds =>
  Array.from(selectedIds || new Set()).map(String);

export default {
  getNoteIdentity,
  toggleSelectedId,
  collectSelectableIds,
  selectAllIds,
  selectRangeIds,
  pruneSelectedIds,
  listSelectedIds,
};
