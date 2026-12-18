/**
 * API 端点常量（相对 axios 实例 baseURL：`${API_URL}/api/v1`）
 *
 * 硬约束：
 * 1. 所有值必须以 `/` 开头、以 `/` 结尾，且**绝不能**包含 `/api/v1` 前缀。
 *    否则 axios 的 combineURLs 会拼成 `/api/v1/api/v1/...`（前缀翻倍 → 404）。
 * 2. 后端挂载前缀 + DRF router 资源名都要算进去，例如 notes 列表是
 *    `/notes/notes/`（`api/v1/notes/` 挂载 + `notes` 资源），不是 `/notes/`。
 * 3. 新增/修改端点后运行：`python -X utf8 scripts/api_contract.py`
 *
 * 说明：本表的键必须与实际调用点一一对应，缺失的键会让
 * `API_ENDPOINTS.SEARCH.X` 变成 undefined，进而在 `instance.get(undefined)` 处抛错。
 */

export const API_ENDPOINTS = {
  // 笔记（挂载 api/v1/notes/，router 资源名 notes）
  NOTES: {
    BASE: '/notes/notes/',
    DETAIL: id => `/notes/notes/${id}/`,
    CATEGORIES: '/notes/categories/',
    TAGS: '/notes/tags/',
    ATTACHMENTS: '/notes/attachments/',
    ANNOTATIONS: '/notes/annotations/',
    DRAWING_PATHS: '/notes/drawing-paths/',
    REMINDERS: '/notes/reminders/',
    VERSIONS: '/notes/versions/',
    SHARE: '/notes/shares/',
    // 回收站（NA-HOME-07）：已删除列表 / 恢复 / 彻底删除。
    TRASH: '/notes/notes/trash/',
    RESTORE: id => `/notes/notes/${id}/restore/`,
    PERMANENT: id => `/notes/notes/${id}/permanent/`,
  },

  // 知识图谱（挂载 api/v1/knowledge-graph/）
  KNOWLEDGE_GRAPH: {
    // 完整图谱在 /knowledge-graph/graph/（后端 KnowledgeGraphViewSet.list，返回
    // {data:{nodes,edges},error}）。/knowledge-graph/nodes/ 是节点分页列表，
    // 断言 nodes/edges 必然失败（AUD-C-001）。
    BASE: '/knowledge-graph/graph/',
    NODES: '/knowledge-graph/nodes/',
    NODE_DETAIL: id => `/knowledge-graph/nodes/${id}/`,
    EDGES: '/knowledge-graph/edges/',
    EDGE_DETAIL: id => `/knowledge-graph/edges/${id}/`,
    FIND_PATH: '/knowledge-graph/graph/find-path/',
    ANALYZE: '/knowledge-graph/graph/analyze/',
    GENERATE_TAGS: '/knowledge-graph/graph/generate-tags/',
    RELATED_CONCEPTS: id => `/knowledge-graph/nodes/${id}/related-concepts/`,
    SEARCH: '/knowledge-graph/graph/search/',
    EXPORT: '/knowledge-graph/io/export/',
    IMPORT: '/knowledge-graph/io/import/',
  },

  // 搜索（挂载 api/v1/search/）
  SEARCH: {
    BASE: '/search/search/query/',
    // 后端无独立"高级搜索"端点，复用主搜索视图的过滤参数
    ADVANCED: '/search/search/query/',
    SEMANTIC: '/search/semantic/',
    // 后端暂无 tags 搜索端点（待补；当前调用会 404，见 docs/API契约缺陷池.md）
    TAGS: '/search/search/query/',
    SUGGESTIONS: '/search/suggestions/',
    TEXT: '/search/text/',
    VOICE: '/search/voice/',
    IMAGE: '/search/image/',
    HISTORY: '/search/history/',
    CLEAR_HISTORY: '/search/clear-history/',
    KNOWLEDGE_GRAPH: '/search/knowledge-graph/',
  },
};

export default API_ENDPOINTS;
