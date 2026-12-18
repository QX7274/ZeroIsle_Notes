/**
 * 搜索历史本地持久化（NA-SEARCH-09）。
 *
 * 之前 `searchSlice.addToSearchHistory` 的持久化分支是空实现：
 * 历史只存在 Redux 内存里，重启即失；`searchApi.getSearchHistory` 的离线分支
 * 却会去读 `StorageItem` 的 `search_history_<scope>`，形成「只读不写」。
 *
 * 本模块把读写收敛到同一处，底层复用 redux-persist 也在用的 realmStorage
 * （Realm `StorageItem` 表），因此与 `searchApi` 的离线读取键完全一致。
 */

import realmStorage from '../../utils/realmStorage';

export const DEFAULT_SEARCH_HISTORY_SCOPE = 'home';
export const SEARCH_HISTORY_LIMIT = 100;
const KNOWN_SCOPES = ['home', 'category', 'community', 'all'];

export const getSearchHistoryKey = (scope = DEFAULT_SEARCH_HISTORY_SCOPE) =>
  `search_history_${scope || DEFAULT_SEARCH_HISTORY_SCOPE}`;

/**
 * 把历史条目收敛成可持久化的纯对象，兼容历史版本直接存字符串的情况。
 */
export const normalizeSearchHistoryEntry = (entry, scope) => {
  if (typeof entry === 'string') {
    const query = entry.trim();
    return query ? { query, mode: 'text', timestamp: null, scope } : null;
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
    timestamp: entry.timestamp || null,
    scope: entry.scope || scope,
  };
};

/**
 * 读取某个作用域下的搜索历史；任何异常都降级为空数组，不影响搜索页打开。
 * @param {string} scope home | category | community | all
 * @param {number} limit 最多返回条数
 * @returns {Promise<Array<{query:string, mode:string, timestamp:string|null, scope:string}>>}
 */
export const loadSearchHistory = async (
  scope = DEFAULT_SEARCH_HISTORY_SCOPE,
  limit = 10,
) => {
  const resolvedScope = scope || DEFAULT_SEARCH_HISTORY_SCOPE;
  try {
    const raw = await realmStorage.getItem(getSearchHistoryKey(resolvedScope));
    if (!raw) {
      return [];
    }
    const parsed = typeof raw === 'string' ? JSON.parse(raw) : raw;
    if (!Array.isArray(parsed)) {
      return [];
    }
    return parsed
      .map(entry => normalizeSearchHistoryEntry(entry, resolvedScope))
      .filter(Boolean)
      .slice(0, Math.max(0, limit));
  } catch (error) {
    console.warn(
      '[searchHistoryStore] 读取搜索历史失败:',
      error?.message || error,
    );
    return [];
  }
};

/**
 * 保存某个作用域下的搜索历史（最多 100 条）。
 */
export const saveSearchHistory = async (
  scope = DEFAULT_SEARCH_HISTORY_SCOPE,
  history = [],
) => {
  const resolvedScope = scope || DEFAULT_SEARCH_HISTORY_SCOPE;
  const entries = (Array.isArray(history) ? history : [])
    .map(entry => normalizeSearchHistoryEntry(entry, resolvedScope))
    .filter(Boolean)
    .slice(0, SEARCH_HISTORY_LIMIT);

  try {
    await realmStorage.setItem(
      getSearchHistoryKey(resolvedScope),
      JSON.stringify(entries),
    );
    return entries;
  } catch (error) {
    console.warn(
      '[searchHistoryStore] 保存搜索历史失败:',
      error?.message || error,
    );
    return entries;
  }
};

/**
 * 清除所有已登记作用域的历史。清除是幂等的，单键失败不影响其他键。
 * 作用域随入口扩展（mind_map/knowledge_graph 等），因此优先枚举真实键，
 * 枚举不可用时退回固定清单。
 */
export const clearSearchHistoryStore = async () => {
  let scopes = KNOWN_SCOPES;
  try {
    if (typeof realmStorage.getAllKeys === 'function') {
      const keys = await realmStorage.getAllKeys();
      const discovered = (Array.isArray(keys) ? keys : [])
        .filter(key => typeof key === 'string' && key.startsWith('search_history_'))
        .map(key => key.slice('search_history_'.length))
        .filter(Boolean);
      scopes = Array.from(new Set([...KNOWN_SCOPES, ...discovered]));
    }
  } catch (error) {
    scopes = KNOWN_SCOPES;
  }

  await Promise.all(
    scopes.map(async scope => {
      try {
        await realmStorage.removeItem(getSearchHistoryKey(scope));
      } catch (error) {
        console.warn(
          '[searchHistoryStore] 清除搜索历史失败:',
          scope,
          error?.message || error,
        );
      }
    }),
  );
};
