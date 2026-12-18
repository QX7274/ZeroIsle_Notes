/**
 * 知识图谱API服务
 */
import instance from './apiClient';
import { unwrapResponse } from './unwrapResponse';
import { API_ENDPOINTS } from '../../constants/api';
import networkService from '../network/networkService';
import authService from '../auth/authService';

const isExpectedOfflineKnowledgeGraphError = (error) => {
  const message = error?.message || '';

  return (
    error?.isNetworkError ||
    message === 'Network Error' ||
    message.includes('网络未连接') ||
    message.includes('网络连接失败') ||
    message.includes('timeout') ||
    message.includes('network') ||
    message.includes('socket') ||
    message.includes('ECONNREFUSED') ||
    message.includes('Failed to connect')
  );
};

/**
 * 获取知识图谱
 * @param {object} params - 查询参数
 * @returns {Promise} - 知识图谱数据
 */
export const getKnowledgeGraph = async (params = {}) => {
  try {
    // 确保authService已初始化
    try {
      if (!authService) {
        console.error('知识图谱API: authService未导入');
        throw new Error('authService未导入');
      }

      // 确保authService已初始化
      if (!authService.initialized) {
        console.log('知识图谱API: 正在初始化authService...');
        await authService.initialize();
        console.log('知识图谱API: authService初始化完成');
      }

      const token = await authService.getAuthToken();
      console.log('知识图谱API: 获取到认证令牌:', token ? '有效' : '无效');
    } catch (authError) {
      console.error('知识图谱API: authService初始化失败:', authError);
      // 不抛出错误，继续执行，让API客户端处理认证
    }

    // 检查网络连接
    const netInfo = await networkService.checkConnectionState();
    if (!netInfo?.isOnline) {
      console.log('知识图谱API: 网络未连接');
      throw new Error('网络未连接，请检查网络设置');
    }

    console.log('知识图谱API: 开始获取知识图谱数据');
    const response = await instance.get(API_ENDPOINTS.KNOWLEDGE_GRAPH.BASE, { params });

    // 后端 KGResponse 形状：{data: {nodes, edges}, error, meta}。
    // 旧实现断言响应顶层就是 {nodes, edges}，把正常响应当成错误（AUD-C-001）。
    const body = unwrapResponse(response);
    const payload = body && typeof body === 'object' && 'data' in body ? body.data : body;

    if (
      !payload ||
      typeof payload !== 'object' ||
      (!Array.isArray(payload.nodes) && !Array.isArray(payload.edges))
    ) {
      // 协议错误不是网络错误；打标记避免被下面的 catch 误报为「网络连接失败」。
      const protocolError = new Error('知识图谱响应缺少 nodes/edges 字段');
      protocolError.isProtocolError = true;
      throw protocolError;
    }

    return {
      success: true,
      data: {
        nodes: Array.isArray(payload.nodes) ? payload.nodes : [],
        edges: Array.isArray(payload.edges) ? payload.edges : [],
      },
    };
  } catch (error) {
    if (error?.isProtocolError) {
      throw error;
    }

    // 根据错误类型返回不同的错误信息
    let errorMessage = '获取知识图谱失败';
    let isNetworkError = false;

    if (isExpectedOfflineKnowledgeGraphError(error) || error.message?.includes('网络')) {
      errorMessage = '网络连接失败，请检查网络设置';
      isNetworkError = true;
    } else if (error.response) {
      // 服务器返回了错误状态码
      switch (error.response.status) {
        case 401:
          // 对于401错误，显式抛错，避免伪成功
          console.log('知识图谱API: 401认证错误');
          throw new Error('认证过期，无法获取知识图谱');
        case 403:
          errorMessage = '没有权限访问知识图谱';
          break;
        case 404:
          errorMessage = '知识图谱不存在';
          break;
        case 500:
          errorMessage = '服务器错误，请稍后重试';
          break;
        default:
          errorMessage = `服务器返回错误(${error.response.status}): ${error.response.data?.message || '未知错误'}`;
      }
    } else {
      errorMessage = '网络连接失败，请检查网络设置';
      isNetworkError = true;
    }

    if (!isNetworkError || !__DEV__) {
      console.error('知识图谱API: 获取知识图谱失败:', error);
      console.log('知识图谱API: 错误详情:', error.message);
      console.log('知识图谱API: 错误状态码:', error.response?.status);
    }

    const enrichedError = new Error(errorMessage);
    enrichedError.isNetworkError = isNetworkError;
    enrichedError.statusCode = error.response?.status;
    enrichedError.originalError = error;
    throw enrichedError;
  }
};

/**
 * 获取所有节点
 * @param {object} params - 查询参数
 * @returns {Promise} - 节点列表
 */
export const getAllNodes = async (params = {}) => {
  try {
    const response = await instance.get(API_ENDPOINTS.KNOWLEDGE_GRAPH.NODES, { params });
    return {
      success: true,
      data: unwrapResponse(response),
    };
  } catch (error) {
    // 特殊处理401错误
    if (error.response && error.response.status === 401) {
      console.log('知识图谱API: getAllNodes 401认证错误');
      throw new Error('认证过期，无法获取节点列表');
    }

    throw error;
  }
};

/**
 * 获取节点详情
 * @param {string} id - 节点ID
 * @returns {Promise} - 节点详情
 */
export const getNodeById = async (id) => {
  try {
    const response = await instance.get(API_ENDPOINTS.KNOWLEDGE_GRAPH.NODE_DETAIL(id));
    return {
      success: true,
      data: unwrapResponse(response),
    };
  } catch (error) {
    throw error;
  }
};

/**
 * 创建节点
 * @param {object} nodeData - 节点数据
 * @returns {Promise} - 创建结果
 */
export const createNode = async (nodeData) => {
  try {
    const response = await instance.post(API_ENDPOINTS.KNOWLEDGE_GRAPH.NODES, nodeData);
    return {
      success: true,
      data: unwrapResponse(response),
    };
  } catch (error) {
    throw error;
  }
};

/**
 * 更新节点
 * @param {string} id - 节点ID
 * @param {object} nodeData - 节点数据
 * @returns {Promise} - 更新结果
 */
export const updateNode = async (id, nodeData) => {
  try {
    const response = await instance.put(API_ENDPOINTS.KNOWLEDGE_GRAPH.NODE_DETAIL(id), nodeData);
    return {
      success: true,
      data: unwrapResponse(response),
    };
  } catch (error) {
    throw error;
  }
};

/**
 * 删除节点
 * @param {string} id - 节点ID
 * @returns {Promise} - 删除结果
 */
export const deleteNode = async (id) => {
  try {
    await instance.delete(API_ENDPOINTS.KNOWLEDGE_GRAPH.NODE_DETAIL(id));
    return {
      success: true,
    };
  } catch (error) {
    throw error;
  }
};

/**
 * 获取所有边
 * @param {object} params - 查询参数
 * @returns {Promise} - 边列表
 */
export const getAllEdges = async (params = {}) => {
  try {
    const response = await instance.get(API_ENDPOINTS.KNOWLEDGE_GRAPH.EDGES, { params });
    return {
      success: true,
      data: unwrapResponse(response),
    };
  } catch (error) {
    throw error;
  }
};

/**
 * 获取边详情
 * @param {string} id - 边ID
 * @returns {Promise} - 边详情
 */
export const getEdgeById = async (id) => {
  try {
    const response = await instance.get(API_ENDPOINTS.KNOWLEDGE_GRAPH.EDGE_DETAIL(id));
    return {
      success: true,
      data: unwrapResponse(response),
    };
  } catch (error) {
    throw error;
  }
};

/**
 * 创建边
 * @param {object} edgeData - 边数据
 * @returns {Promise} - 创建结果
 */
export const createEdge = async (edgeData) => {
  try {
    const response = await instance.post(API_ENDPOINTS.KNOWLEDGE_GRAPH.EDGES, edgeData);
    return {
      success: true,
      data: unwrapResponse(response),
    };
  } catch (error) {
    throw error;
  }
};

/**
 * 更新边
 * @param {string} id - 边ID
 * @param {object} edgeData - 边数据
 * @returns {Promise} - 更新结果
 */
export const updateEdge = async (id, edgeData) => {
  try {
    const response = await instance.put(API_ENDPOINTS.KNOWLEDGE_GRAPH.EDGE_DETAIL(id), edgeData);
    return {
      success: true,
      data: unwrapResponse(response),
    };
  } catch (error) {
    throw error;
  }
};

/**
 * 删除边
 * @param {string} id - 边ID
 * @returns {Promise} - 删除结果
 */
export const deleteEdge = async (id) => {
  try {
    await instance.delete(API_ENDPOINTS.KNOWLEDGE_GRAPH.EDGE_DETAIL(id));
    return {
      success: true,
    };
  } catch (error) {
    throw error;
  }
};

/**
 * 查找路径
 * @param {string} sourceId - 源节点ID
 * @param {string} targetId - 目标节点ID
 * @param {object} params - 查询参数
 * @returns {Promise} - 路径结果
 */
export const findPath = async (sourceId, targetId, params = {}) => {
  try {
    // 后端 find_path 是 POST action，且从 request.data 读取 id；
    // 之前用 GET+params 会 405，路径查找永远失败。
    const response = await instance.post(API_ENDPOINTS.KNOWLEDGE_GRAPH.FIND_PATH, {
      source_id: sourceId,
      target_id: targetId,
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
 * 分析图谱
 * @param {object} params - 分析参数
 * @returns {Promise} - 分析结果
 */
export const analyzeGraph = async (params = {}) => {
  try {
    const response = await instance.get(API_ENDPOINTS.KNOWLEDGE_GRAPH.ANALYZE, { params });
    return {
      success: true,
      data: unwrapResponse(response),
    };
  } catch (error) {
    throw error;
  }
};

/**
 * 生成标签
 * @param {object} params - 生成参数
 * @returns {Promise} - 生成结果
 */
export const generateTags = async (params = {}) => {
  try {
    const response = await instance.get(API_ENDPOINTS.KNOWLEDGE_GRAPH.GENERATE_TAGS, { params });
    return {
      success: true,
      data: unwrapResponse(response),
    };
  } catch (error) {
    throw error;
  }
};

/**
 * 获取相关概念
 * @param {string} id - 节点ID
 * @param {object} params - 查询参数
 * @returns {Promise} - 相关概念列表
 */
export const getRelatedConcepts = async (id, params = {}) => {
  try {
    const response = await instance.get(API_ENDPOINTS.KNOWLEDGE_GRAPH.RELATED_CONCEPTS(id), { params });
    return {
      success: true,
      data: unwrapResponse(response),
    };
  } catch (error) {
    throw error;
  }
};

const knowledgeGraphApi = {
  getKnowledgeGraph,
  getAllNodes,
  getNodeById,
  createNode,
  updateNode,
  deleteNode,
  getAllEdges,
  getEdgeById,
  createEdge,
  updateEdge,
  deleteEdge,
  findPath,
  analyzeGraph,
  generateTags,
  getRelatedConcepts,
};

export default knowledgeGraphApi;
