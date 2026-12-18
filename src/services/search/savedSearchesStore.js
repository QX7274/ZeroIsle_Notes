/**
 * 保存的搜索（NA-SEARCH-13）。
 *
 * 搜索历史回答「刚才搜过什么」，保存搜索回答「以后还要反复搜什么」：
 * 用户可以在结果页把当前关键词与筛选条件存下来，下次一键重跑。
 *
 * 底层与搜索历史共用 realmStorage（Realm `StorageItem` 表），
 * 键为 `saved_searches_<scope>`，不依赖网络与服务端。
 */

import realmStorage from '../../utils/realmStorage';

export const DEFAULT_SAVED_SEARCH_SCOPE = 'home';
export const SAVED_SEARCH_LIMIT = 20;

export const getSavedSearchesKey = (scope = DEFAULT_SAVED_SEARCH_SCOPE) =>
  `saved_searches_${scope || DEFAULT_SAVED_SEARCH_SCOPE}`;

const normalizeDateValue = value => {
  if (!value) {
    return null;
  }
  if (value instanceof Date) {
    return Number.isNaN(value.getTime()) ? null : value.toISOString();
  }
  return typeof value === 'string' ? value : null;
};

export const normalizeSavedSearchFilters = (filters = {}) => ({
  contentType: filters.contentType || 'all',
  tags: Array.isArray(filters.tags)
    ? filters.tags.map(tag => String(tag)).filter(Boolean)
    : [],
  dateFrom: normalizeDateValue(filters.dateFrom),
  dateTo: normalizeDateValue(filters.dateTo),
  sortBy: filters.sortBy || 'relevance',
});

/**
 * 把任意输入收敛成可持久化的保存项；query 为空时返回 null。
 */
export const normalizeSavedSearch = (entry, scope) => {
  if (typeof entry === 'string') {
    const query = entry.trim();
    return query
      ? {
          query,
          mode: 'text',
          scope: scope || DEFAULT_SAVED_SEARCH_SCOPE,
          filters: normalizeSavedSearchFilters({}),
          createdAt: null,
        }
      : null;
  }
  if (!entry || typeof entry !== 'object') {
    return null;
  }
  const query = String(entry.query || '').trim();
  if (!query) {
    return null;
  }
  return {
    query,
    mode: entry.mode || 'text',
    scope: entry.scope || scope || DEFAULT_SAVED_SEARCH_SCOPE,
    filters: normalizeSavedSearchFilters(entry.filters),
    createdAt: entry.createdAt || null,
  };
};

const sameSearch = (a, b) =>
  a.query === b.query && (a.mode || 'text') === (b.mode || 'text');

/**
 * 读取某个作用域下的保存搜索；异常降级为空数组，不影响结果页打开。
 */
export const loadSavedSearches = async (
  scope = DEFAULT_SAVED_SEARCH_SCOPE,
  limit = SAVED_SEARCH_LIMIT,
) => {
  const resolvedScope = scope || DEFAULT_SAVED_SEARCH_SCOPE;
  try {
    const raw = await realmStorage.getItem(getSavedSearchesKey(resolvedScope));
    if (!raw) {
      return [];
    }
    const parsed = typeof raw === 'string' ? JSON.parse(raw) : raw;
    if (!Array.isArray(parsed)) {
      return [];
    }
    return parsed
      .map(entry => normalizeSavedSearch(entry, resolvedScope))
      .filter(Boolean)
      .slice(0, Math.max(0, limit));
  } catch (error) {
    console.warn(
      '[savedSearchesStore] 读取保存搜索失败:',
      error?.message || error,
    );
    return [];
  }
};

const persist = async (scope, entries) => {
  try {
    await realmStorage.setItem(
      getSavedSearchesKey(scope),
      JSON.stringify(entries),
    );
  } catch (error) {
    console.warn(
      '[savedSearchesStore] 保存搜索落盘失败:',
      error?.message || error,
    );
  }
  return entries;
};

/**
 * 保存一条搜索：query+mode 已存在时移到最前并更新筛选条件。
 * @returns {Promise<Array>} 更新后的完整列表（最新在前）
 */
export const saveSavedSearch = async (
  scope = DEFAULT_SAVED_SEARCH_SCOPE,
  search = {},
) => {
  const resolvedScope = scope || DEFAULT_SAVED_SEARCH_SCOPE;
  const current = await loadSavedSearches(resolvedScope, SAVED_SEARCH_LIMIT);
  const normalized = normalizeSavedSearch(search, resolvedScope);
  if (!normalized) {
    return current;
  }
  const entry = {
    ...normalized,
    createdAt: normalized.createdAt || new Date().toISOString(),
  };
  const next = [
    entry,
    ...current.filter(item => !sameSearch(item, entry)),
  ].slice(0, SAVED_SEARCH_LIMIT);
  return persist(resolvedScope, next);
};

/**
 * 删除一条保存搜索（按 query+mode 匹配，mode 缺省为 text）。
 */
export const removeSavedSearch = async (
  scope = DEFAULT_SAVED_SEARCH_SCOPE,
  target = {},
) => {
  const resolvedScope = scope || DEFAULT_SAVED_SEARCH_SCOPE;
  const current = await loadSavedSearches(resolvedScope, SAVED_SEARCH_LIMIT);
  const normalized = normalizeSavedSearch(target, resolvedScope);
  if (!normalized) {
    return current;
  }
  // 只给 query（字符串或没有 mode 的对象）时按关键词删除所有模式，符合用户直觉。
  const queryOnly = typeof target === 'string' || !target?.mode;
  const next = current.filter(item =>
    queryOnly ? item.query !== normalized.query : !sameSearch(item, normalized),
  );
  return persist(resolvedScope, next);
};

export const isSavedSearch = (searches, query, mode = 'text') => {
  const target = String(query || '').trim();
  if (!target) {
    return false;
  }
  return (Array.isArray(searches) ? searches : []).some(
    item => item.query === target && (item.mode || 'text') === mode,
  );
};
