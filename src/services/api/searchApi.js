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

const toPlainLocalNote = note => ({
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
});

/**
 * 本地笔记搜索（直接查 Realm，不依赖首页已加载的前 50 条）。
 * 标题/正文先在 Realm 侧做子串过滤，最多物化 `limit` 条，避免 10 万条全量扫描。
 * @param {string} query
 * @param {{limit?:number, currentUserId?:string|null}} options
 * @returns {Promise<Array<Object>>}
 */
export const searchLocalNotes = async (query, { limit = 1000, currentUserId } = {}) => {
  const realm = await realmService.getRealm();
  const ownerId =
    currentUserId === undefined ? await getCurrentSyncUserId() : currentUserId;

  const trimmed = String(query || '').trim();
  let results = realm.objects('Note').filtered('is_deleted == false');
  if (trimmed) {
    results = results.filtered(
      'title CONTAINS[c] $0 OR content CONTAINS[c] $0',
      trimmed,
    );
  }

  results = filterByOwner(results, ownerId);

  const page = results.sorted('updated_at', true).slice(0, limit);
  return Array.from(page)
    .filter(note => isOwnedByUser(note, ownerId))
    .map(toPlainLocalNote);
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
