/**
 * 搜索结果筛选与排序（NA-SEARCH-05）。
 *
 * 从 `SearchResultsScreen` 抽出为纯函数，便于验证日期区间、标签与排序；
 * 屏幕只负责维护筛选状态和渲染。
 */

export const NOTE_SUBTYPE_FILTER_ALIASES = Object.freeze([
  'note',
  'text',
  'markdown',
  'md',
  'card',
  'paged_note',
  'paged',
  'fluid_paged',
  'pdf',
  'doc',
  'docx',
  'word',
  'ppt',
  'pptx',
  'image',
  'audio',
  'video',
  'file',
]);

export const getSearchResultType = item =>
  String(
    item?.noteType ||
      item?.note_type ||
      item?.type ||
      item?.entity_type ||
      '',
  ).toLowerCase();

export const matchesSearchContentType = (item, contentType) => {
  if (!contentType || contentType === 'all') {
    return true;
  }
  const type = getSearchResultType(item);
  if (contentType === 'note') {
    return NOTE_SUBTYPE_FILTER_ALIASES.includes(type);
  }
  if (contentType === 'knowledge') {
    return type === 'knowledge' || type === 'knowledge_node';
  }
  return type === contentType;
};

const getItemDate = item => {
  const value = item?.createdAt || item?.created_at;
  if (!value) {
    return null;
  }
  const date = value instanceof Date ? value : new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
};

const getItemUpdatedDate = item => {
  const value = item?.updatedAt || item?.updated_at;
  if (!value) {
    return null;
  }
  const date = value instanceof Date ? value : new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
};

const matchesTag = (item, tagId) => {
  if (!Array.isArray(item?.tags)) {
    return false;
  }
  return item.tags.some(
    tag => tag?.id === tagId || tag?.name === tagId || tag === tagId,
  );
};

/**
 * @param {Array<Object>} results 原始结果
 * @param {Object} filters {contentType, tags, dateFrom, dateTo, sortBy}
 * @returns {Array<Object>} 新数组（不修改入参）
 */
export const applySearchResultFilters = (results = [], filters = {}) => {
  let filtered = Array.isArray(results) ? [...results] : [];

  if (filters.contentType && filters.contentType !== 'all') {
    filtered = filtered.filter(item =>
      matchesSearchContentType(item, filters.contentType),
    );
  }

  if (Array.isArray(filters.tags) && filters.tags.length > 0) {
    filtered = filtered.filter(item =>
      filters.tags.some(tagId => matchesTag(item, tagId)),
    );
  }

  if (filters.dateFrom) {
    const fromDate = new Date(filters.dateFrom);
    if (!Number.isNaN(fromDate.getTime())) {
      filtered = filtered.filter(item => {
        const itemDate = getItemDate(item);
        return itemDate ? itemDate >= fromDate : false;
      });
    }
  }

  if (filters.dateTo) {
    const toDate = new Date(filters.dateTo);
    if (!Number.isNaN(toDate.getTime())) {
      toDate.setHours(23, 59, 59, 999);
      filtered = filtered.filter(item => {
        const itemDate = getItemDate(item);
        return itemDate ? itemDate <= toDate : false;
      });
    }
  }

  switch (filters.sortBy) {
    case 'date_desc':
      filtered.sort(
        (a, b) => (getItemDate(b)?.getTime() || 0) - (getItemDate(a)?.getTime() || 0),
      );
      break;
    case 'date_asc':
      filtered.sort(
        (a, b) => (getItemDate(a)?.getTime() || 0) - (getItemDate(b)?.getTime() || 0),
      );
      break;
    case 'updated_desc':
      filtered.sort(
        (a, b) =>
          (getItemUpdatedDate(b)?.getTime() || 0) -
          (getItemUpdatedDate(a)?.getTime() || 0),
      );
      break;
    case 'title_asc':
      filtered.sort((a, b) => String(a.title || '').localeCompare(String(b.title || '')));
      break;
    case 'title_desc':
      filtered.sort((a, b) => String(b.title || '').localeCompare(String(a.title || '')));
      break;
    default:
      break;
  }

  return filtered;
};
