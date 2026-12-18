/**
 * 首页手动排序（NA-ORG-12）。
 *
 * 顺序数组只保存在本机 Realm `StorageItem`（key `note_manual_order`），
 * 不上行后端、不写 Note schema——手动顺序是设备个人偏好，不是笔记内容。
 * 数组元素为笔记 id 字符串；未进入数组的新笔记排在已排序笔记之后，
 * 保持列表原本的相对顺序，避免新建后凭空跳到顶部。
 *
 * 注意：手动顺序是全局的，分类/标签/智能视图只是过滤它的子集；
 * 隐藏笔记仍保留在数组中，切回全部视图时顺序不丢。
 */

import realmService from '../database/realmService';

export const MANUAL_ORDER_KEY = 'note_manual_order';

const normalizeId = value => (value == null ? '' : String(value));

/** 读取顺序数组，坏 JSON / 非数组 / 非字符串项一律丢弃，返回空数组。 */
export const parseManualOrder = raw => {
  if (!raw) {
    return [];
  }
  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return [];
  }
  if (!Array.isArray(parsed)) {
    return [];
  }
  const seen = new Set();
  const result = [];
  parsed.forEach(item => {
    const id = normalizeId(item).trim();
    if (id && !seen.has(id)) {
      seen.add(id);
      result.push(id);
    }
  });
  return result;
};

/** 追加已知 id 到顺序数组末尾；已有项保持原位，不产生重复。 */
export const mergeManualOrder = (order, ids) => {
  const base = Array.isArray(order)
    ? order.map(normalizeId).filter(Boolean)
    : [];
  const seen = new Set(base);
  const appended = [];
  (ids || []).forEach(item => {
    const id = normalizeId(item).trim();
    if (id && !seen.has(id)) {
      seen.add(id);
      appended.push(id);
    }
  });
  return appended.length ? [...base, ...appended] : base;
};

export const getNoteKey = note => normalizeId(note && (note._id || note.id));

/**
 * 按顺序数组排列笔记。数组里的 id 按索引升序；不在数组中的笔记保留
 * 调用方传入的相对顺序并排在最后（稳定排序）。
 */
export const sortNotesByManualOrder = (notes, order) => {
  const list = Array.isArray(notes) ? notes : [];
  if (!list.length) {
    return [];
  }
  const rank = new Map();
  (Array.isArray(order) ? order : []).forEach((id, index) => {
    const key = normalizeId(id);
    if (key && !rank.has(key)) {
      rank.set(key, index);
    }
  });
  return list
    .map((note, index) => ({
      note,
      index,
      rank: rank.has(getNoteKey(note)) ? rank.get(getNoteKey(note)) : Infinity,
    }))
    .sort((a, b) => a.rank - b.rank || a.index - b.index)
    .map(item => item.note);
};

/**
 * 在「当前可见子集」内上移/下移一项。
 *
 * 顺序数组可能包含被筛掉的笔记，因此不能简单交换相邻数组项；这里沿方向
 * 找到下一个仍可见的 id 再交换，跳过的隐藏项保持原位。返回新数组；
 * 没有可交换目标时返回原数组引用（调用方据此判断无需保存/刷新）。
 */
export const moveManualOrderItem = (
  order,
  sourceId,
  direction,
  visibleIds,
) => {
  const list = Array.isArray(order) ? [...order] : [];
  const source = normalizeId(sourceId);
  const index = list.indexOf(source);
  if (index < 0) {
    return order;
  }
  const visible = new Set(
    (visibleIds || []).map(normalizeId).filter(Boolean),
  );
  const step = direction === 'up' ? -1 : direction === 'down' ? 1 : 0;
  if (!step) {
    return order;
  }
  let target = index + step;
  while (target >= 0 && target < list.length && !visible.has(list[target])) {
    target += step;
  }
  if (target < 0 || target >= list.length) {
    return order;
  }
  const [item] = list.splice(index, 1);
  list.splice(target, 0, item);
  return list;
};

const getRealmSafe = async realmOverride => {
  if (realmOverride) {
    return realmOverride;
  }
  return realmService.getRealm();
};

/** 读取本机顺序；Realm 不可用或读取失败按无顺序处理，不影响列表展示。 */
export const loadManualOrder = async realmOverride => {
  try {
    const realm = await getRealmSafe(realmOverride);
    if (!realm) {
      return [];
    }
    const items = realm
      .objects('StorageItem')
      .filtered('key = $0', MANUAL_ORDER_KEY);
    if (!items || items.length === 0) {
      return [];
    }
    return parseManualOrder(items[0].value);
  } catch (error) {
    console.warn('读取手动排序失败:', error?.message || error);
    return [];
  }
};

/** 保存顺序数组；写入失败向上抛，调用方需提示用户「顺序未保存」。 */
export const saveManualOrder = async (order, realmOverride) => {
  const value = JSON.stringify(
    (Array.isArray(order) ? order : []).map(normalizeId).filter(Boolean),
  );
  const realm = await getRealmSafe(realmOverride);
  if (!realm) {
    throw new Error('本地数据库不可用，无法保存手动排序');
  }
  realm.write(() => {
    const existing = realm
      .objects('StorageItem')
      .filtered('key = $0', MANUAL_ORDER_KEY);
    if (existing.length > 0) {
      existing[0].value = value;
      existing[0].updated_at = new Date();
      return;
    }
    realm.create('StorageItem', {
      key: MANUAL_ORDER_KEY,
      value,
      created_at: new Date(),
      updated_at: new Date(),
    });
  });
  return true;
};

export default {
  MANUAL_ORDER_KEY,
  parseManualOrder,
  mergeManualOrder,
  getNoteKey,
  sortNotesByManualOrder,
  moveManualOrderItem,
  loadManualOrder,
  saveManualOrder,
};
