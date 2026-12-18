/**
 * 首页笔记视图过滤（收藏 / 归档）。
 *
 * 纯函数，供 HomeScreen、列表刷新与测试共用：
 * - 默认「全部」不包含已归档笔记（与 Realm 主查询 is_archived = false 一致）；
 * - 「收藏」只包含未归档的收藏笔记；
 * - 「归档」只包含已归档笔记。
 */
export const NOTE_LIST_FILTERS = [
  { id: 'all', label: '全部' },
  { id: 'favorite', label: '收藏' },
  { id: 'archived', label: '归档' },
  { id: 'unsynced', label: '未同步' },
];

export const matchesNoteListFilter = (note, filter = 'all') => {
  if (!note || note.__placeholder) {
    return false;
  }
  const archived = note.is_archived === true;
  switch (filter) {
    case 'favorite':
      return note.is_favorite === true && !archived;
    case 'archived':
      return archived;
    case 'unsynced':
      // 旧笔记没有显式 is_synced 时按「未同步」处理，避免它们在视图里消失。
      return !archived && note.is_synced !== true;
    case 'all':
    default:
      return !archived;
  }
};

export const filterNotesForView = (notes, filter = 'all') =>
  (Array.isArray(notes) ? notes : []).filter(note =>
    matchesNoteListFilter(note, filter),
  );

/**
 * 按分类过滤（NA-ORG-06）。
 *
 * 首页的分类筛选是「视图过滤」之外的第二维条件：只在传入 categoryId 时生效，
 * 未传时保持原列表不变（含占位项由调用方自行处理）。
 */
export const filterNotesByCategory = (notes, categoryId) => {
  const list = Array.isArray(notes) ? notes : [];
  if (!categoryId) {
    return list;
  }
  const target = String(categoryId);
  return list.filter(note => {
    if (!note || note.__placeholder) {
      return false;
    }
    return String(note.category_id || '') === target;
  });
};

/**
 * 按标签过滤（NA-HOME-11）。
 *
 * 标签是视图与分类之外的第三维条件：笔记 `tags` 存标签名，未传时保持原列表不变。
 */
export const filterNotesByTag = (notes, tag) => {
  const list = Array.isArray(notes) ? notes : [];
  const target = String(tag == null ? '' : tag).trim();
  if (!target) {
    return list;
  }
  return list.filter(note => {
    if (!note || note.__placeholder) {
      return false;
    }
    return Array.from(note.tags || []).some(
      name => String(name == null ? '' : name).trim() === target,
    );
  });
};

/** 首页视图 → Realm summary 查询过滤参数。 */
export const noteListFilterToQueryOptions = (filter = 'all') => {
  switch (filter) {
    case 'favorite':
      return { is_archived: false, is_favorite: true };
    case 'archived':
      return { is_archived: true };
    case 'unsynced':
      return { is_archived: false, is_synced: false };
    case 'all':
    default:
      return { is_archived: false };
  }
};

/**
 * 智能视图（NA-ORG-12）：在「全部/收藏/归档/未同步」之外，按内容状态快速筛选。
 * 只做客户端过滤，不改动 Realm 主查询；与分类、标签条件叠加生效。
 */
export const NOTE_SMART_VIEWS = [
  {
    id: 'week',
    label: '本周新建',
    icon: 'date-range',
    description: '本周创建的未归档笔记',
  },
  {
    id: 'uncategorized',
    label: '未分类',
    icon: 'folder-open',
    description: '还没有归入分类的笔记',
  },
  {
    id: 'inbox',
    label: '待整理',
    icon: 'inbox',
    description: '既没有分类、也没有标签的笔记',
  },
];

const toDate = value => {
  if (value == null || value === '') {
    return null;
  }
  if (value instanceof Date) {
    return Number.isNaN(value.getTime()) ? null : value;
  }
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
};

/** 本周起点（本地时区周一 00:00），导出便于测试固定时钟。 */
export const startOfWeek = (now = new Date()) => {
  const start = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const day = start.getDay();
  start.setDate(start.getDate() - (day === 0 ? 6 : day - 1));
  return start;
};

const hasCategory = note => {
  const value = note?.category_id ?? note?.category;
  if (value == null || value === '') {
    return false;
  }
  if (typeof value === 'object') {
    return Boolean(value.id || value.name);
  }
  return true;
};

const hasTags = note => {
  const tags = note?.tags;
  if (!tags) {
    return false;
  }
  return Array.from(tags).filter(Boolean).length > 0;
};

/**
 * 单条笔记是否属于某个智能视图。smartView 为空时恒为 true（不筛选）。
 * 所有智能视图都排除归档笔记与占位项，避免与主视图口径冲突。
 */
export const matchesSmartView = (note, smartView, now = new Date()) => {
  if (!smartView) {
    return true;
  }
  if (!note || note.__placeholder || note.is_archived === true) {
    return false;
  }
  switch (smartView) {
    case 'week': {
      const created = toDate(note.created_at ?? note.createdAt ?? note.updated_at);
      return created != null && created >= startOfWeek(now);
    }
    case 'uncategorized':
      return !hasCategory(note);
    case 'inbox':
      return !hasCategory(note) && !hasTags(note);
    default:
      return true;
  }
};

export const filterNotesBySmartView = (notes, smartView, now = new Date()) => {
  if (!smartView) {
    return Array.isArray(notes) ? notes : [];
  }
  return (Array.isArray(notes) ? notes : []).filter(note =>
    matchesSmartView(note, smartView, now),
  );
};

/**
 * 在本地列表上应用收藏/归档字段；若更新后的笔记不再属于当前视图则移除。
 * Redux 侧的正式状态由 `updateNote` thunk 更新，这里只维护首页本地列表的即时反馈。
 */
export const applyNoteFlagToList = (
  notes,
  noteId,
  field,
  value,
  filter = 'all',
) => {
  const targetId = String(noteId);
  return (Array.isArray(notes) ? notes : [])
    .map(note => {
      const id = note && (note._id || note.id);
      return id != null && String(id) === targetId
        ? { ...note, [field]: value }
        : note;
    })
    .filter(note => matchesNoteListFilter(note, filter));
};

/**
 * 置顶优先排序（NA-HOME-14）：置顶笔记浮到已加载列表最前，其余保持原排序。
 * 分页边界仍由数据源决定；这里只调整当前已加载 summary 的展示顺序。
 */
export const applyPinnedFirst = notes => {
  const list = Array.isArray(notes) ? notes : [];
  const pinned = [];
  const rest = [];
  list.forEach(note => {
    if (note && note.is_pinned === true) {
      pinned.push(note);
    } else {
      rest.push(note);
    }
  });
  return pinned.concat(rest);
};

/**
 * 批量收藏/归档是否为「取消」语义（NA-HOME-12）。
 *
 * 只有选中项全部已置位时才执行取消；否则统一置位。
 * 选中集合为空或列表里找不到对应笔记时按「置位」处理，避免误取消。
 */
export const resolveBatchFlagTarget = (notes, ids, field) => {
  const selected = new Set((Array.isArray(ids) ? ids : []).map(String));
  if (selected.size === 0) {
    return true;
  }
  const matched = (Array.isArray(notes) ? notes : []).filter(note => {
    if (!note || note.__placeholder) {
      return false;
    }
    const id = note._id != null ? note._id : note.id;
    return id != null && selected.has(String(id));
  });
  if (matched.length === 0) {
    return true;
  }
  return !matched.every(note => note[field] === true);
};

/** 选中项是否全部已置位：用于按钮图标/文案展示双向语义。 */
export const areAllBatchFlagsSet = (notes, ids, field) =>
  resolveBatchFlagTarget(notes, ids, field) === false;

/**
 * 拆分批量写结果（NA-HOME-12）：返回成功的 id 与失败的 id。
 *
 * 先写列表再报错的旧实现会让失败项看起来也更新成功；这里只把
 * 成功的 id 应用到本地列表，失败项保持原值并计入提示。
 */
export const splitBatchFlagResults = (ids, results) => {
  const succeeded = [];
  const failed = [];
  (Array.isArray(ids) ? ids : []).forEach((id, index) => {
    const action = results && results[index];
    const rejected =
      !action || action.meta?.requestStatus === 'rejected' || action.error;
    if (rejected) {
      failed.push(id);
    } else {
      succeeded.push(id);
    }
  });
  return { succeeded, failed };
};

/** 批量收藏/归档/置顶的提示文案（双向）。 */
export const batchFlagLabel = (field, targetValue) => {
  if (field === 'is_favorite') {
    return targetValue ? '收藏' : '取消收藏';
  }
  if (field === 'is_pinned') {
    return targetValue ? '置顶' : '取消置顶';
  }
  return targetValue ? '归档' : '取消归档';
};

export default {
  NOTE_LIST_FILTERS,
  NOTE_SMART_VIEWS,
  matchesNoteListFilter,
  filterNotesForView,
  filterNotesByCategory,
  filterNotesByTag,
  filterNotesBySmartView,
  matchesSmartView,
  startOfWeek,
  noteListFilterToQueryOptions,
  applyNoteFlagToList,
  applyPinnedFirst,
  resolveBatchFlagTarget,
  areAllBatchFlagsSet,
  splitBatchFlagResults,
  batchFlagLabel,
};
