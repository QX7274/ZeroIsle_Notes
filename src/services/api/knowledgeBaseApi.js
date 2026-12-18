/**
 * 知识库 API 服务
 * @description 封装所有与知识库后端交互的API请求。
 */
import apiClient from './apiClient';

const KNOWLEDGE_BASE_ENDPOINT = '/knowledge-bases';

/**
 * 后端 KnowledgeBaseSerializer 返回 snake_case（node_count/edge_count/updated_at），
 * 列表与详情页读的是 camelCase，不映射时统计恒 0、更新时间恒空（AUD-C-008）。
 * 这里统一补齐两套键，保留原始字段以兼容其他调用方。
 */
const normalizeKnowledgeBase = (kb) => {
  if (!kb || typeof kb !== 'object' || Array.isArray(kb)) {
    return kb;
  }
  const normalized = {...kb};
  const fieldMappings = [
    ['node_count', 'nodeCount'],
    ['edge_count', 'edgeCount'],
    ['note_count', 'noteCount'],
    ['member_count', 'memberCount'],
    ['cover_image', 'coverImage'],
    ['is_public', 'isPublic'],
    ['is_archived', 'isArchived'],
    ['created_at', 'createdAt'],
    ['updated_at', 'updatedAt'],
    ['my_role', 'myRole'],
  ];
  fieldMappings.forEach(([snakeCase, camelCase]) => {
    if (normalized[camelCase] === undefined && normalized[snakeCase] !== undefined) {
      normalized[camelCase] = normalized[snakeCase];
    }
  });
  return normalized;
};

const normalizeKnowledgeBasePayload = (payload) => {
  if (Array.isArray(payload)) {
    return payload.map(normalizeKnowledgeBase);
  }
  return normalizeKnowledgeBase(payload);
};

/**
 * 统一把 apiClient 的返回值包装成 {success, data} 形态：
 * - 后端统一包装 {code:0,data:...} 时，apiClient 已解包为 data；
 * - 列表接口可能返回分页对象 {count,results}，这里取 results；
 * - 后端自带 {success:true,data:...} 时同样取 data。
 * 不再依赖此前并不存在的 networkErrorService.handleSuccess/handleError。
 */
const toSuccess = (response, normalize) => {
  let payload = response;
  if (
    payload &&
    typeof payload === 'object' &&
    !Array.isArray(payload) &&
    payload.data !== undefined &&
    (payload.status !== undefined || payload.config !== undefined)
  ) {
    // axios response
    payload = payload.data;
  }
  if (payload && typeof payload === 'object' && payload.success === true && payload.data !== undefined) {
    payload = payload.data;
  } else if (payload && typeof payload === 'object' && Array.isArray(payload.results)) {
    payload = payload.results;
  }
  return {success: true, data: normalize ? normalize(payload) : payload};
};

const toFailure = (error, fallbackMessage) => ({
  success: false,
  // 后端成员/权限接口用 {detail} 返回中文原因；优先展示它，
  // 避免把 axios 的 "Request failed with status code 403" 直接抛给用户。
  message:
    error?.response?.data?.detail ||
    error?.response?.data?.message ||
    error?.message ||
    fallbackMessage,
  error,
});

/**
 * 获取知识库列表
 * @param {object} params - 查询参数 (e.g., { search, page, limit })
 * @returns {Promise<object>} API响应
 */
const getKnowledgeBases = async (params) => {
  try {
    const response = await apiClient.get(`${KNOWLEDGE_BASE_ENDPOINT}/`, { params });
    return toSuccess(response, normalizeKnowledgeBasePayload);
  } catch (error) {
    return toFailure(error, '获取知识库列表失败');
  }
};

/**
 * 创建新知识库
 * @param {object} kbData - 知识库数据 (e.g., { name, description, icon, color })
 * @returns {Promise<object>} API响应
 */
const createKnowledgeBase = async (kbData) => {
  try {
    const response = await apiClient.post(`${KNOWLEDGE_BASE_ENDPOINT}/`, kbData);
    return toSuccess(response, normalizeKnowledgeBasePayload);
  } catch (error) {
    return toFailure(error, '创建知识库失败');
  }
};

/**
 * 获取单个知识库详情
 * @param {string} id - 知识库ID
 * @returns {Promise<object>} API响应
 */
const getKnowledgeBaseDetails = async (id) => {
  try {
    const response = await apiClient.get(`${KNOWLEDGE_BASE_ENDPOINT}/${id}/`);
    return toSuccess(response, normalizeKnowledgeBasePayload);
  } catch (error) {
    return toFailure(error, '获取知识库详情失败');
  }
};

/**
 * 更新知识库
 * @param {string} id - 知识库ID
 * @param {object} kbData - 要更新的数据
 * @returns {Promise<object>} API响应
 */
const updateKnowledgeBase = async (id, kbData) => {
  try {
    const response = await apiClient.put(`${KNOWLEDGE_BASE_ENDPOINT}/${id}/`, kbData);
    return toSuccess(response, normalizeKnowledgeBasePayload);
  } catch (error) {
    return toFailure(error, '更新知识库失败');
  }
};

/**
 * 删除知识库
 * @param {string} id - 知识库ID
 * @returns {Promise<object>} API响应
 */
const deleteKnowledgeBase = async (id) => {
  try {
    const response = await apiClient.delete(`${KNOWLEDGE_BASE_ENDPOINT}/${id}/`);
    return toSuccess(response);
  } catch (error) {
    return toFailure(error, '删除知识库失败');
  }
};

/**
 * 知识库成员统一为页面可直接渲染的形状。
 *
 * 后端 `KnowledgeBaseMemberSerializer` 返回：
 *   {user: {id, username, email}, role, joined_at}
 * 而早期页面按 {id, name, role} 读取，导致姓名恒空、key 缺失。
 * 这里保留原始字段，同时补齐 id/username/email/name/joinedAt。
 */
const normalizeMember = (member) => {
  if (!member || typeof member !== 'object') {
    return member;
  }
  const user = member.user && typeof member.user === 'object' ? member.user : {};
  return {
    ...member,
    id: member.id || user.id || member.user_id,
    username: member.username || user.username || '',
    email: member.email || user.email || '',
    name:
      member.name ||
      user.username ||
      member.username ||
      user.email ||
      member.email ||
      '',
    role: member.role,
    joinedAt: member.joinedAt || member.joined_at,
  };
};

const normalizeMemberPayload = (payload) => {
  if (Array.isArray(payload)) {
    return payload.map(normalizeMember);
  }
  return normalizeMember(payload);
};

/**
 * 获取知识库成员列表
 * @param {string} id - 知识库ID
 * @returns {Promise<object>} API响应
 */
const getKnowledgeBaseMembers = async (id) => {
  try {
    const response = await apiClient.get(`${KNOWLEDGE_BASE_ENDPOINT}/${id}/members/`);
    return toSuccess(response, normalizeMemberPayload);
  } catch (error) {
    return toFailure(error, '获取知识库成员失败');
  }
};

/**
 * 添加知识库成员
 * @param {string} id - 知识库ID
 * @param {object} memberData - {username} 或 {user_id}，以及 {role}
 * @returns {Promise<object>} API响应（成功时为成员列表）
 */
const addKnowledgeBaseMember = async (id, memberData) => {
  try {
    const response = await apiClient.post(
      `${KNOWLEDGE_BASE_ENDPOINT}/${id}/members/`,
      memberData,
    );
    return toSuccess(response, normalizeMemberPayload);
  } catch (error) {
    return toFailure(error, '添加知识库成员失败');
  }
};

/**
 * 更新知识库成员角色
 * @param {string} id - 知识库ID
 * @param {string} userId - 成员用户ID
 * @param {string} role - admin / editor / viewer
 * @returns {Promise<object>} API响应（成功时为成员列表）
 */
const updateKnowledgeBaseMemberRole = async (id, userId, role) => {
  try {
    const response = await apiClient.put(
      `${KNOWLEDGE_BASE_ENDPOINT}/${id}/members/${userId}/`,
      {role},
    );
    return toSuccess(response, normalizeMemberPayload);
  } catch (error) {
    return toFailure(error, '更新成员角色失败');
  }
};

/**
 * 移除知识库成员
 * @param {string} id - 知识库ID
 * @param {string} userId - 成员用户ID
 * @returns {Promise<object>} API响应
 */
const removeKnowledgeBaseMember = async (id, userId) => {
  try {
    const response = await apiClient.delete(
      `${KNOWLEDGE_BASE_ENDPOINT}/${id}/members/${userId}/`,
    );
    return toSuccess(response);
  } catch (error) {
    return toFailure(error, '移除知识库成员失败');
  }
};

/**
 * 获取知识库内的节点列表
 * @param {string} id - 知识库ID
 * @param {object} params - 查询参数
 * @returns {Promise<object>} API响应
 */
const getKnowledgeBaseNodes = async (id, params) => {
  try {
    const response = await apiClient.get(`${KNOWLEDGE_BASE_ENDPOINT}/${id}/nodes/`, { params });
    return toSuccess(response);
  } catch (error) {
    return toFailure(error, '获取知识库内容失败');
  }
};

/**
 * 在知识库中进行问答
 * @param {string} id - 知识库ID
 * @param {object} queryData - 查询数据 (e.g., { query, conversation_history })
 * @returns {Promise<object>} API响应
 */
const askKnowledgeBase = async (id, queryData) => {
  try {
    const response = await apiClient.post(`${KNOWLEDGE_BASE_ENDPOINT}/${id}/ask/`, queryData);
    return toSuccess(response);
  } catch (error) {
    return toFailure(error, '知识库问答失败');
  }
};

/**
 * 获取知识库分析报告
 * @param {string} id - 知识库ID
 * @returns {Promise<object>} API响应
 */
const getKnowledgeBaseAnalysis = async (id) => {
  try {
    const response = await apiClient.get(`${KNOWLEDGE_BASE_ENDPOINT}/${id}/analysis/`);
    return toSuccess(response);
  } catch (error) {
    return toFailure(error, '获取知识库分析失败');
  }
};


/**
 * 在知识库中创建新节点
 * @param {string} kbId - 知识库ID
 * @param {object} nodeData - 节点数据
 * @returns {Promise<object>} API响应
 */
const createNode = async (kbId, nodeData) => {
  try {
    const response = await apiClient.post(`${KNOWLEDGE_BASE_ENDPOINT}/${kbId}/nodes/`, nodeData);
    return toSuccess(response);
  } catch (error) {
    return toFailure(error, '创建节点失败');
  }
};

/**
 * 更新知识库中的节点
 * @param {string} kbId - 知识库ID
 * @param {string} nodeId - 节点ID
 * @param {object} nodeData - 要更新的节点数据
 * @returns {Promise<object>} API响应
 */
const updateNode = async (kbId, nodeId, nodeData) => {
  try {
    const response = await apiClient.put(`${KNOWLEDGE_BASE_ENDPOINT}/${kbId}/nodes/${nodeId}/`, nodeData);
    return toSuccess(response);
  } catch (error) {
    return toFailure(error, '更新节点失败');
  }
};

export default {
  getKnowledgeBases,
  createKnowledgeBase,
  getKnowledgeBaseDetails,
  updateKnowledgeBase,
  deleteKnowledgeBase,
  getKnowledgeBaseMembers,
  addKnowledgeBaseMember,
  updateKnowledgeBaseMemberRole,
  removeKnowledgeBaseMember,
  getKnowledgeBaseNodes,
  createNode, // 导出创建节点函数
  updateNode, // 导出更新节点函数
  askKnowledgeBase,
  getKnowledgeBaseAnalysis,
};

