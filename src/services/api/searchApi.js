/**
 * 搜索API服务
 */
import apiClient from './apiClient';
import { unwrapResponse } from './unwrapResponse';
import { API_ENDPOINTS } from '../../constants/api';
import realmService from '../database/realmService';
import { getCurrentSyncUserId, isOwnedByUser } from '../sync/syncOwner';

/**
 * Realm 结果按当前账号过滤。
 * 无归属（null/空串）保留为旧数据；有明确归属的其他账号记录必须隔离（NA-SEARCH-10）。
 */
const filterByOwner = (results, currentUserId) => {
  if (!currentUserId) {
    return results;
  }
  try {
    return results.filtered(
      'user_id == nil OR user_id == "" OR user_id == $0',
      String(currentUserId),
    );
  } catch (error) {
    // 精简 Realm/mock 不支持该谓词时，调用方仍会做一次 JS 过滤。
    return results;
  }
};

/**
 * 持久化搜索索引行的归属过滤：无主历史行与旧版兜底 user_id（local_user）视为公共旧数据。
 */
const INDEX_FALLBACK_USER_ID = 'local_user';

const filterIndexByOwner = (results, currentUserId) => {
  if (!currentUserId) {
    return results;
  }
  try {
    return results.filtered(
      'user_id == nil OR user_id == "" OR user_id == $0 OR user_id == $1',
      String(currentUserId),
      INDEX_FALLBACK_USER_ID,
    );
  } catch (error) {
    return results;
  }
};

const isIndexRowOwnedBy = (row, currentUserId) => {
  if (!currentUserId) {
    return true;
  }
  const owner = row && row.user_id != null ? String(row.user_id) : '';
  return !owner || owner === INDEX_FALLBACK_USER_ID || owner === String(currentUserId);
};

/**
 * 通过持久化 SearchIndex 表执行本地笔记搜索（避免扫描 Note 大字段）。
 *
 * - 索引行由 noteIndexService 在创建/更新/删除/下行/画布与 PDF 刷新时增量维护，
 *   并在全量重建服务里补齐；索引内容已包含分页文本、PDF 文本/批注、画布文本与附件名；
 * - SearchIndex 缺失（首次运行/旧库未建索引）、被 mock 成 Note 行或缺少主键读取能力时
 *   返回 null，由调用方回退到 Note 子串扫描；
 * - 命中后按 entity_id 自 Note 主键表回表，过滤软删与账号隔离，并把索引全文作为
 *   `searchText` 交给上层倒排引擎继续验证与摘要，使 PDF/OCR 等派生文本可被最终命中。
 *
 * @returns {Array<Object>|null} 命中笔记数组；索引不可用时返回 null
 */
const searchNotesViaPersistentIndex = (realm, trimmedQuery, ownerId, limit) => {
  if (!realm || typeof realm.objects !== 'function') {
    return null;
  }
  let noteIndexRows;
  try {
    const indexCollection = realm.objects('SearchIndex');
    if (!indexCollection || typeof indexCollection.filtered !== 'function') {
      return null;
    }
    noteIndexRows = indexCollection.filtered(
      'entity_type == $0 AND is_deleted == false',
      'note',
    );
    if (!noteIndexRows || typeof noteIndexRows.length !== 'number') {
      return null;
    }
    if (noteIndexRows.length === 0) {
      return null;
    }
    const sample = noteIndexRows[0];
    if (!sample || sample.entity_id === undefined || sample.entity_type === undefined) {
      // 兼容只 mock 了 Note 集合的简化 Realm：识别不出索引行就回退。
      return null;
    }

    let matched = noteIndexRows;
    if (trimmedQuery) {
      matched = noteIndexRows.filtered(
        'title CONTAINS[c] $0 OR content CONTAINS[c] $0 OR ANY keywords CONTAINS[c] $0 OR ANY tags CONTAINS[c] $0',
        trimmedQuery,
      );
    }
    matched = filterIndexByOwner(matched, ownerId);

    if (!matched || typeof matched.sorted !== 'function' || typeof matched.slice !== 'function') {
      return null;
    }
    if (typeof realm.objectForPrimaryKey !== 'function') {
      return null;
    }
    const page = matched.sorted('updated_at', true).slice(0, limit);
    const rows = Array.from(page || []);
    const notes = [];
    for (let i = 0; i < rows.length; i += 1) {
      const row = rows[i];
      if (!row || !isIndexRowOwnedBy(row, ownerId)) {
        continue;
      }
      let note = null;
      try {
        note = realm.objectForPrimaryKey('Note', String(row.entity_id));
      } catch (error) {
        note = null;
      }
      if (!note || note.is_deleted === true || !isOwnedByUser(note, ownerId)) {
        continue;
      }
      notes.push(toPlainLocalNote(note, row.content));
    }
    return notes;
  } catch (error) {
    return null;
  }
};

const toPlainLocalNote = (note, searchText) => ({
  _id: String(note._id),
  id: note.id != null ? String(note.id) : String(note._id),
  title: String(note.title || ''),
  content: String(note.content || ''),
  type: note.type ? String(note.type) : undefined,
  noteType: note.noteType ? String(note.noteType) : undefined,
  tags:
    note.tags && typeof note.tags.length === 'number'
      ? Array.from(note.tags).map(String)
      : Array.isArray(note.tags)
        ? note.tags.map(String)
        : [],
  category_id: note.category_id ? String(note.category_id) : null,
  file_name: note.file_name ? String(note.file_name) : null,
  file_uri: note.file_uri ? String(note.file_uri) : null,
  uri: note.uri ? String(note.uri) : null,
  path: note.path ? String(note.path) : null,
  file_path: note.file_path ? String(note.file_path) : null,
  url: note.url ? String(note.url) : null,
  user_id: note.user_id ? String(note.user_id) : null,
  // NA-SEARCH-05：结果页按创建时间筛选/排序，本地结果必须带时间字段。
  created_at: note.created_at instanceof Date ? note.created_at : null,
  createdAt: note.created_at instanceof Date ? note.created_at : null,
  updated_at: note.updated_at instanceof Date ? note.updated_at : new Date(),
  updatedAt: note.updated_at instanceof Date ? note.updated_at : new Date(),
  // 来自 SearchIndex 的派生全文（正文 + 分页/PDF/OCR/批注/附件名）：供倒排引擎
  // 二次校验与摘要使用，不替换展示用 content。
  ...(typeof searchText === 'string' && searchText.length > 0
    ? { searchText }
    : {}),
});

/**
 * 本地笔记搜索（不依赖首页已加载的前 50 条）。
 *
 * 优先使用持久化 SearchIndex（含正文/分页文本/PDF 文本/OCR/批注/附件名，6 项已入索引）
 * 做过滤、按 note updated_at 倒序取 Top-K，再按 entity_id 回表 Note 主键；
 * 索引缺失或环境不支持时回退到原有 Note 标题/正文子串扫描。
 * @param {string} query
 * @param {{limit?:number, currentUserId?:string|null}} options
 * @returns {Promise<Array<Object>>}
 */
export const searchLocalNotes = async (query, { limit = 1000, currentUserId } = {}) => {
  const realm = await realmService.getRealm();
  const ownerId =
    currentUserId === undefined ? await getCurrentSyncUserId() : currentUserId;

  const trimmed = String(query || '').trim();
  const cap = Number.isFinite(Number(limit)) && Number(limit) > 0 ? Math.floor(Number(limit)) : 1000;

  const indexed = searchNotesViaPersistentIndex(realm, trimmed, ownerId, cap);
  if (indexed !== null) {
    return indexed;
  }

  let results = realm.objects('Note').filtered('is_deleted == false');
  if (trimmed) {
    results = results.filtered(
      'title CONTAINS[c] $0 OR content CONTAINS[c] $0',
      trimmed,
    );
  }

  results = filterByOwner(results, ownerId);

  const page = results.sorted('updated_at', true).slice(0, cap);
  return Array.from(page)
    .filter(note => isOwnedByUser(note, ownerId))
    .map(note => toPlainLocalNote(note));
};

/**
 * 基础搜索
 * @param {string} query - 搜索关键�?
 * @param {object} params - 搜索参数
 * @returns {Promise} - 搜索结果
 */
export const search = async (query, params = {}) => {
  try {
    const response = await apiClient.get(API_ENDPOINTS.SEARCH.BASE, {
      params: {
        q: query,
        ...params,
      },
    });
    return {
      success: true,
      data: unwrapResponse(response),
    };
  } catch (error) {
    throw error;
  }
};

/**
 * 高级搜索
 * @param {object} searchParams - 高级搜索参数
 * @returns {Promise} - 搜索结果
 */
export const advancedSearch = async (searchParams) => {
  try {
    const response = await apiClient.get(API_ENDPOINTS.SEARCH.ADVANCED, {
      params: searchParams,
    });
    return {
      success: true,
      data: unwrapResponse(response),
    };
  } catch (error) {
    throw error;
  }
};

/**
 * 语义搜索
 * @param {string} query - 搜索关键�?
 * @param {object} params - 搜索参数
 * @returns {Promise} - 搜索结果
 */
export const semanticSearch = async (query, params = {}) => {
  try {
    const response = await apiClient.post(API_ENDPOINTS.SEARCH.SEMANTIC, {
      query,
      ...params,
    });
    return {
      success: true,
      data: unwrapResponse(response),
    };
  } catch (error) {
    throw error;
  }
};

/**
 * 标签搜索
 * @param {Array<string>} tags - 标签列表
 * @param {object} params - 搜索参数
 * @returns {Promise} - 搜索结果
 */
export const searchByTags = async (tags, params = {}) => {
  try {
    const response = await apiClient.get(API_ENDPOINTS.SEARCH.TAGS, {
      // 后端无 tags 搜索端点：降级为关键词查询（见 docs/API契约缺陷池.md）
      params: {
        q: Array.isArray(tags) ? tags.join(' ') : String(tags || ''),
        ...params,
      },
    });
    return {
      success: true,
      data: unwrapResponse(response),
    };
  } catch (error) {
    throw error;
  }
};

/**
 * 获取搜索建议
 * @param {string} query - 搜索关键�?
 * @param {number} limit - 限制数量
 * @returns {Promise} - 搜索建议
 */
export const getSearchSuggestions = async (query, limit = 5) => {
  try {
    // 尝试在线获取搜索建议
    try {
      const response = await apiClient.get(API_ENDPOINTS.SEARCH.SUGGESTIONS, {
        params: {
          prefix: query,
          limit,
        },
      });
      return {
        success: true,
        data: unwrapResponse(response),
      };
    } catch (onlineError) {
      console.log('在线获取搜索建议失败，尝试离线生成建议:', onlineError.message);

      // 在线获取失败，尝试离线生成建议（性能优化：避免全量扫描 content）
      const realm = await realmService.getRealm();
      const loweredQuery = (query || '').toLowerCase();

      // 仅使用 title 生成建议，避免 10 万条笔记场景下扫描 content
      const currentUserId = await getCurrentSyncUserId();
      const notes = filterByOwner(
        realm.objects('Note').filtered('is_deleted == false'),
        currentUserId,
      )
        .sorted('updated_at', true)
        .slice(0, 500);

      const keywords = new Set();
      for (const note of notes) {
        if (!isOwnedByUser(note, currentUserId)) {
          continue;
        }
        const title = String(note.title || '');
        const titleLower = title.toLowerCase();
        if (!loweredQuery || !titleLower.includes(loweredQuery)) {
          continue;
        }

        // 简单切词：按空白切分，并做去重
        const words = title.split(/\s+/).filter(w => w.length >= 2);
        for (const w of words) {
          if (w.toLowerCase().includes(loweredQuery)) {
            keywords.add(w);
            if (keywords.size >= limit * 5) {
              break;
            }
          }
        }
        if (keywords.size >= limit * 5) {
          break;
        }
      }

      const suggestions = Array.from(keywords)
        .slice(0, limit)
        .map(text => ({ text }));

      return {
        success: true,
        data: {
          suggestions,
          isOfflineSuggestions: true,
        },
      };
    }
  } catch (error) {
    throw error;
  }
};

/**
 * 文本搜索
 * @param {string} query - 搜索文本
 * @param {object} params - 搜索参数
 * @returns {Promise} - 搜索结果
 */
export const textSearch = async (query, params = {}) => {
  try {
    // 尝试在线搜索
    try {
      const response = await apiClient.post(API_ENDPOINTS.SEARCH.TEXT, {
        query,
        options: params,
      });
      return {
        success: true,
        data: unwrapResponse(response),
      };
    } catch (onlineError) {
      console.log('在线搜索失败，尝试离线搜索:', onlineError.message);

      // 在线搜索失败，尝试使用 SearchIndex 执行本地搜索 (性能优化：避免全量 Note 扫描)
      const realm = await realmService.getRealm();
      const searchQuery = (query || '').toLowerCase();

      // 使用 SearchIndex 模型执行过滤
      // SearchIndex 表不含 strokeData 等大字段，查询速度远快于 Note 表
      const currentUserId = await getCurrentSyncUserId();
      let indexResults = filterByOwner(
        realm.objects('SearchIndex').filtered('is_deleted == false'),
        currentUserId,
      );

      if (searchQuery) {
        indexResults = indexResults.filtered(
          'title CONTAINS[c] $0 OR content CONTAINS[c] $0 OR ANY keywords CONTAINS[c] $0 OR ANY tags CONTAINS[c] $0',
          searchQuery
        );
      }

      // 排序并分页
      const totalResults = indexResults.length;
      const skip = params.skip || 0;
      const limit = params.limit || 20;
      const page = indexResults.sorted('updated_at', true).slice(skip, skip + limit);

      // 转换为输出格式
      const results = Array.from(page)
        .filter(idx => isOwnedByUser(idx, currentUserId))
        .map(idx => ({
        _id: idx.entity_id,
        title: idx.title,
        type: idx.entity_type,
        user_id: idx.user_id,
        updated_at: idx.updated_at,
        // 标记为来自索引
        isFromIndex: true,
      }));

      return {
        success: true,
        data: {
          results,
          isOfflineSearch: true,
          isDegraded: totalResults > 1000, // 提示用户结果较多
          totalResults,
        },
      };
    }
  } catch (error) {
    throw error;
  }
};

/**
 * 语音搜索
 * @param {string} audioBase64 - 音频Base64数据
 * @param {object} params - 搜索参数
 * @returns {Promise} - 搜索结果
 */
export const voiceSearch = async (audioBase64, params = {}) => {
  try {
    // 尝试在线语音搜索
    try {
      const response = await apiClient.post(API_ENDPOINTS.SEARCH.VOICE, {
        audio_base64: audioBase64,
        ...params,
      });
      return {
        success: true,
        data: unwrapResponse(response),
      };
    } catch (onlineError) {
      console.log('在线语音搜索失败:', onlineError.message);
      throw new Error('离线模式下无法执行语音搜索，请连接网络后重试');
    }
  } catch (error) {
    throw error;
  }
};

/**
 * 图像搜索
 * @param {string} imageBase64 - 图像Base64数据
 * @param {object} params - 搜索参数
 * @returns {Promise} - 搜索结果
 */
export const imageSearch = async (imageBase64, params = {}) => {
  try {
    // 尝试在线图像搜索
    try {
      const response = await apiClient.post(API_ENDPOINTS.SEARCH.IMAGE, {
        image_base64: imageBase64,
        ...params,
      });
      return {
        success: true,
        data: unwrapResponse(response),
      };
    } catch (onlineError) {
      console.log('在线图像搜索失败:', onlineError.message);
      throw new Error('离线模式下无法执行图像搜索，请连接网络后重试');
    }
  } catch (error) {
    throw error;
  }
};

/**
 * 获取搜索历史
 * @param {number} limit - 限制数量
 * @param {string} scope - 搜索范围，可选值：'home', 'category', 'community'
 * @returns {Promise} - 搜索历史
 */
export const getSearchHistory = async (limit = 10, scope = 'home') => {
  try {
    // 尝试在线获取搜索历史
    try {
      const response = await apiClient.get(API_ENDPOINTS.SEARCH.HISTORY, {
        params: { limit, scope },
      });
      return {
        success: true,
        data: unwrapResponse(response),
      };
    } catch (onlineError) {
      console.log('在线获取搜索历史失败，尝试从本地获取:', onlineError.message);

      // 从本地存储获取搜索历史
      // 已移除 offlineStorageService 导入，现在直接使用 realmService
      const realm = await realmService.getRealm();
      const item = realm.objects('StorageItem').filtered(`key = "search_history_${scope}"`);
      const history = item.length > 0 ? JSON.parse(item[0].value) : [];

      return {
        success: true,
        data: {
          history: history.slice(0, limit),
          isOfflineHistory: true,
        },
      };
    }
  } catch (error) {
    throw error;
  }
};

/**
 * 清除搜索历史
 * @returns {Promise} - 操作结果
 */
export const clearSearchHistory = async () => {
  try {
    const response = await apiClient.delete(API_ENDPOINTS.SEARCH.CLEAR_HISTORY);
    return {
      success: true,
      data: unwrapResponse(response),
    };
  } catch (error) {
    throw error;
  }
};

/**
 * 知识图谱搜索
 * @param {string} query - 搜索关键�?
 * @param {object} params - 搜索参数
 * @returns {Promise} - 搜索结果
 */
export const knowledgeGraphSearch = async (query, params = {}) => {
  try {
    const response = await apiClient.post(API_ENDPOINTS.SEARCH.KNOWLEDGE_GRAPH, {
      query,
      options: params,
    });
    return {
      success: true,
      data: unwrapResponse(response),
    };
  } catch (error) {
    throw error;
  }
};

const searchApi = {
  search,
  advancedSearch,
  semanticSearch,
  searchByTags,
  getSearchSuggestions,
  searchLocalNotes,
  textSearch,
  voiceSearch,
  imageSearch,
  getSearchHistory,
  clearSearchHistory,
  knowledgeGraphSearch,
};

export default searchApi;
