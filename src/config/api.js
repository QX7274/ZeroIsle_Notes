/**
 * API配置文件
 * 定义API基础URL和各个模块的端点
 */

// 从主配置文件导入API配置
import { API_URL, API_VERSION, API_TIMEOUT } from './index';

// 根据环境选择API基础URL
export const API_BASE_URL = `${API_URL}/api/${API_VERSION}`;

// 调试信息 - 详细显示API基础URL的构建过程
console.log('API_URL:', API_URL);
console.log('API_VERSION:', API_VERSION);
console.log('API基础URL构建过程:', `${API_URL}/api/${API_VERSION}`);

// 检查API路径是否正确
console.log('后端API路径示例:', `${API_URL}/api/v1/notes/`);

// 调试信息
console.log('API_BASE_URL:', API_BASE_URL);

// 请求超时时间（毫秒）
export const REQUEST_TIMEOUT = API_TIMEOUT;

// API端点
export const API_ENDPOINTS = {
  // 认证相关
  AUTH: {
    LOGIN: '/auth/login/',
    REGISTER: '/auth/register/',
    REGISTER_USERNAME: '/auth/register/username/',
    REGISTER_EMAIL: '/auth/register/email/',
    REGISTER_PHONE: '/auth/register/phone/',
    // 当前后端正式口径：手机号 + 验证码登录仍走 /auth/login/
    // 保留常量名以兼容旧调用方，但底层指向真实可用接口。
    LOGIN_CODE: '/auth/login/',
    LOGIN_WECHAT: '/auth/wechat_login/',
    LOGIN_QQ: '/auth/qq_login/',
    REFRESH_TOKEN: '/auth/token/refresh/',
    PROFILE: '/auth/profile/',
    NOTIFICATION_PREFERENCES: '/auth/settings/notification_preferences/',
    CHANGE_PASSWORD: '/auth/password/change/',
    RESET_PASSWORD: '/auth/password/reset/',
    // 契约门禁说明（以下 4 个后端并不存在，已删除常量，调用方改为显式报错）：
    // 1) 密码重置没有"独立验证验证码"接口：验证码在 POST /auth/password/reset/
    //    时由 PasswordResetSerializer 一次性校验，故移除 VERIFY_RESET_CODE。
    // 2) 后端没有"邮箱验证"接口（VERIFY_EMAIL 原本也无人调用），已移除。
    // 3) 第三方解绑只提供按绑定记录主键的 DELETE /auth/third-party/{pk}/unbind/，
    //    原先无参的 UNBIND_WECHAT/UNBIND_QQ 后端不存在，已移除；调用方需传绑定记录 id。
    // 当前后端正式口径：发送验证码接口为 /auth/verification-code/
    SEND_VERIFICATION_CODE: '/auth/verification-code/',
    BIND_EMAIL: '/auth/bind/email/',
    BIND_PHONE: '/auth/bind/phone/',
    BIND_WECHAT: '/auth/bind/wechat/',
    BIND_QQ: '/auth/bind/qq/',
  },

  // 笔记相关（后端挂载 api/v1/notes/，DRF router 资源名也是 notes → /notes/notes/）
  NOTES: {
    BASE: '/notes/notes/',
    DETAIL: (id) => `/notes/notes/${id}/`,
    // 后端已提供 POST /notes/notes/{id}/favorite/（RealmNoteViewSet.favorite）
    FAVORITE: (id) => `/notes/notes/${id}/favorite/`,
    STATS: '/notes/notes/statistics/',
    TAGS: '/notes/tags/',
    CATEGORIES: '/notes/categories/',
    ATTACHMENTS: '/notes/attachments/',
    ANNOTATIONS: '/notes/annotations/',
    DRAWING_PATHS: '/notes/drawing-paths/',
    VERSIONS: '/notes/versions/',
    // 笔记模板（NA-DATA-10）：后端 router 注册为 templates。
    TEMPLATES: '/notes/templates/',
    TEMPLATE_DETAIL: (id) => `/notes/templates/${id}/`,
    TEMPLATE_APPLY: (id) => `/notes/templates/${id}/apply/`,
    PUBLIC_TEMPLATES: '/notes/templates/public_templates/',
    // 历史版本统一走 /notes/versions/（服务端无 /notes/{id}/history/）
    HISTORY: (id) => '/notes/versions/',
    EXPORT: '/notes/backups/export/',
    IMPORT: '/notes/backups/import_backup/',
    // 回收站（NA-HOME-07）：与 constants/api.js 保持同名同路径。
    TRASH: '/notes/notes/trash/',
    RESTORE: (id) => `/notes/notes/${id}/restore/`,
    PERMANENT: (id) => `/notes/notes/${id}/permanent/`,
  },

  // 知识图谱相关
  KNOWLEDGE_GRAPH: {
    BASE: '/knowledge-graph/graph/',
    NODES: '/knowledge-graph/nodes/',
    NODE_DETAIL: (id) => `/knowledge-graph/nodes/${id}/`,
    EDGES: '/knowledge-graph/edges/',
    EDGE_DETAIL: (id) => `/knowledge-graph/edges/${id}/`,
    FIND_PATH: '/knowledge-graph/graph/find-path/',
    ANALYZE: '/knowledge-graph/graph/analyze/',
    GENERATE_TAGS: '/knowledge-graph/graph/generate-tags/',
    RELATED_CONCEPTS: (id) => `/knowledge-graph/nodes/${id}/related-concepts/`,
    // 自动分类和知识图谱构建
    AUTO_CLASSIFY: '/knowledge-graph/auto/auto-classify/',
    SUGGEST_TAGS: '/knowledge-graph/auto/suggest-tags/',
    EXTRACT_KEYWORDS: '/knowledge-graph/auto/extract-keywords/',
    FIND_SIMILAR_NOTES: '/knowledge-graph/auto/find-similar-notes/',
    INTEGRATE_NOTES: '/knowledge-graph/auto/integrate-notes/',
    BUILD_GRAPH: '/knowledge-graph/auto/build-graph/',
    BUILD_USER_GRAPH: '/knowledge-graph/auto/build-user-graph/',
    ANALYZE_CONNECTIONS: '/knowledge-graph/auto/analyze-connections/',
    SUGGEST_RELATED_CONTENT: '/knowledge-graph/auto/suggest-related-content/',
  },

  // AI助手相关
  AI_ASSISTANT: {
    BASE: '/ai-assistant/',
    CHAT: '/ai-assistant/chat/',
    CHAT_STREAM: '/ai-assistant/chat/stream/',
    SUMMARIZE: '/ai-assistant/summarize/',
    GENERATE: '/ai-assistant/generate/',
    TRANSLATE: '/ai-assistant/translate/',
    ANALYZE_SENTIMENT: '/ai-assistant/analyze-sentiment/',
    TRANSCRIBE: '/ai-assistant/transcribe/',
    ANALYZE_IMAGE: '/ai-assistant/analyze-image/',
    PROCESS: '/ai-assistant/process/', // AI通用处理端点
    MODELS: '/ai-assistant/models/',
    RESET_SESSION: '/ai-assistant/reset-session/',
    CONVERSATIONS: '/ai-assistant/conversations/',
    CONVERSATION_DETAIL: (id) => `/ai-assistant/conversations/${id}/`,
    PROMPT_TEMPLATES: '/ai-assistant/prompt-templates/',
    PROMPT_TEMPLATE_DETAIL: (id) => `/ai-assistant/prompt-templates/${id}/`,
    USAGE: '/ai-assistant/usage-records/',
  },

  // 代码执行相关
  CODE: {
    RUN: '/code/run/',
    DETECT: '/code/detect/',
    COMPLETE: '/code/complete/',
    FORMAT: '/code/format/',
    LINT: '/code/lint/',
    SNIPPETS: '/code/snippets/',
    SNIPPET_DETAIL: (id) => `/code/snippets/${id}/`,
  },

  // 语音识别相关
  VOICE: {
    TRANSCRIBE: '/voice-recognition/transcribe/',
    COMMAND: '/voice-recognition/command/',
    MEETING: '/voice-recognition/meeting/',
    LANGUAGES: '/voice-recognition/languages/',
    HISTORY: '/voice-recognition/history/',
    TRANSCRIPTION: '/voice-recognition/transcriptions/',
    SERVICE_STATUS: '/voice-recognition/service-status/',
    OFFLINE_MODELS: '/voice-recognition/offline-models/',
    DOWNLOAD_MODEL: '/voice-recognition/offline-models/download/',
    DELETE_MODEL: '/voice-recognition/offline-models/delete/',
    CHANGE_MODEL: '/voice-recognition/offline-models/change/',
    TOGGLE_MODE: '/voice-recognition/toggle-mode/',
    MEETING_SUMMARY: '/voice-recognition/meeting-summary/',
  },

  // 搜索相关
  SEARCH: {
    BASE: '/search/search/query/',
    ADVANCED: '/search/search/query/',
    SEMANTIC: '/search/semantic/',
    TAGS: '/search/search/query/',
    TEXT: '/search/text/',
    VOICE: '/search/voice/',
    IMAGE: '/search/image/',
    HISTORY: '/search/history/',
    CLEAR_HISTORY: '/search/clear-history/',
    SUGGESTIONS: '/search/suggestions/',
    KNOWLEDGE_GRAPH: '/search/knowledge-graph/',
  },

  // 社区相关
  COMMUNITY: {
    POSTS: '/community/posts/',
    POST_DETAIL: (id) => `/community/posts/${id}/`,
    LIKE_POST: (id) => `/community/posts/${id}/like/`,
    // 评论：后端提供 /community/comments/ 以及 /community/comments/by_post/?post_id=...
    COMMENTS: '/community/comments/',
    COMMENTS_BY_POST: (id) => `/community/comments/by_post/?post_id=${id}`,
    COMMENT_DETAIL: (id) => `/community/comments/${id}/`,
    LIKE_COMMENT: (id) => `/community/comments/${id}/like/`,
    FOLLOW: (id) => '/community/follows/toggle/',
    FOLLOWERS: (id) => '/community/follows/followers/',
    FOLLOWING: (id) => '/community/follows/following/',
    CATEGORIES: '/community/categories/',
    TAGS: '/community/tags/',
    POPULAR_TAGS: '/community/tags/popular/',
    NOTIFICATIONS: '/community/notifications/',
    NOTIFICATION_DETAIL: (id) => `/community/notifications/${id}/`,
    MARK_NOTIFICATION_READ: (id) => `/community/notifications/${id}/mark_as_read/`,
  },

  // 通知相关
  NOTIFICATION: {
    BASE: '/notifications/',
    DETAIL: (id) => `/notifications/${id}/`,
    MARK_AS_READ: (id) => `/notifications/${id}/mark_as_read/`,
    MARK_ALL_AS_READ: '/notifications/mark_all_as_read/',
    UNREAD_COUNT: '/notifications/unread_count/',
    DELETE_ALL: '/notifications/delete_all/',
  },

  // 提醒相关（后端挂载 api/v1/reminders/，不是 /reminder/）
  REMINDER: {
    BASE: '/reminders/reminders/',
    // 从笔记创建提醒是顶层固定路径；/reminders/reminders/from-note/ 会被详情路由吞掉。
    FROM_NOTE: '/reminders/from-note/',
    DETAIL: (id) => `/reminders/reminders/${id}/`,
    COMPLETE: (id) => `/reminders/reminders/${id}/complete/`,
    // 服务端动作名为 cancel / delay（仅 uuid 主键路由存在）
    CANCEL_OCCURRENCE: (id) => `/reminders/reminders/${id}/cancel/`,
    RESCHEDULE_OCCURRENCE: (id) => `/reminders/reminders/${id}/delay/`,
    REOPEN: (id) => `/reminders/reminders/${id}/reopen/`,
    ENABLE: (id) => `/reminders/mongo/reminders/${id}/enable/`,
    DISABLE: (id) => `/reminders/mongo/reminders/${id}/disable/`,
    // 列表视图仅 Mongo 视图集提供
    UPCOMING: '/reminders/mongo/reminders/upcoming/',
    OVERDUE: '/reminders/mongo/reminders/overdue/',
    TODAY: '/reminders/mongo/reminders/today/',
    CATEGORIES: '/reminders/categories/',
    TAGS: '/reminders/tags/',
    STATISTICS: '/reminders/statistics/',
    CALENDAR: '/reminders/calendar/',
    DAY: '/reminders/mongo/reminders/day/',
    EXPORT: '/reminders/export/',
    IMPORT: '/reminders/import/',
    DAILY_SUMMARY: '/reminders/daily-summary/',
    CALENDAR_INTEGRATION: (id) => `/reminders/reminders/${id}/calendar-integration/`,
    SYNC_TO_CALENDAR: (id) => `/reminders/reminders/${id}/sync-to-calendar/`,
    REMOVE_FROM_CALENDAR: (id) => `/reminders/reminders/${id}/remove-from-calendar/`,
    IMPORT_FROM_CALENDAR: '/reminders/import-from-calendar/',
    EXPORT_TO_CALENDAR: '/reminders/export-to-calendar/',
    MONGO: {
      BASE: '/reminders/mongo/reminders/',
      DETAIL: (id) => `/reminders/mongo/reminders/${id}/`,
      COMPLETE: (id) => `/reminders/mongo/reminders/${id}/complete/`,
      REOPEN: (id) => `/reminders/reminders/${id}/reopen/`,
      ENABLE: (id) => `/reminders/mongo/reminders/${id}/enable/`,
      DISABLE: (id) => `/reminders/mongo/reminders/${id}/disable/`,
      CALENDAR: '/reminders/mongo/reminders/calendar/',
      DAY: '/reminders/mongo/reminders/day/',
      CALENDAR_INTEGRATION: (id) => `/reminders/mongo/reminders/${id}/calendar-integration/`,
    },
  },

  // 画布相关
  CANVAS: {
    BASE: '/canvas/canvases/',
    DETAIL: (id) => `/canvas/canvases/${id}/`,
    ELEMENTS: '/canvas/elements/',
    ELEMENT_DETAIL: (id) => `/canvas/elements/${id}/`,
    EXPORT: (id) => `/canvas/canvases/${id}/export/`,
    IMPORT: '/canvas/import/',
  },

  // 群组相关
  GROUPS: {
    BASE: '/groups/',
    DETAIL: (id) => `/groups/${id}/`,
    MEMBERS: (id) => `/groups/${id}/members/`,
    INVITE: (id) => `/groups/${id}/invite/`,
    INVITE_CANDIDATES: (id) => `/groups/${id}/invite-candidates/`,
    LEAVE: (id) => `/groups/${id}/leave/`,
    GENERATE_JOIN_CODE: (id) => `/groups/${id}/generate-join-code/`,
    JOIN_BY_CODE: '/groups/join-by-code/',
    INVITATIONS: '/groups/invitations/',
    ACCEPT_INVITATION: (id) => `/groups/invitations/${id}/accept/`,
    REJECT_INVITATION: (id) => `/groups/invitations/${id}/reject/`,
    SHARED_SCREENS: '/groups/shared-screens/',
    JOIN_SCREEN_SHARE: (id) => `/groups/shared-screens/${id}/join/`,
    PAUSE_SCREEN_SHARE: (id) => `/groups/shared-screens/${id}/pause/`,
    RESUME_SCREEN_SHARE: (id) => `/groups/shared-screens/${id}/resume/`,
    END_SCREEN_SHARE: (id) => `/groups/shared-screens/${id}/end/`,
  },

  // 文档转换相关
  DOCUMENT_CONVERTER: {
    CONVERT: '/document-converter/convert/',
    STATUS: (id) => `/document-converter/status/${id}/`,
  },

  // 同步相关
  SYNC: {
    DATA: '/sync/data/',
    NOTES: '/sync/notes/',
    REMINDERS: '/sync/reminders/',
    SETTINGS: '/sync/settings/',
    STATUS: '/sync/status/',
  },
};

// 错误码
export const ERROR_CODES = {
  // 认证相关
  AUTH_REQUIRED: 401,
  INVALID_TOKEN: 401,
  TOKEN_EXPIRED: 401,
  INVALID_CREDENTIALS: 401,
  USER_NOT_FOUND: 404,
  USER_ALREADY_EXISTS: 400,
  INVALID_VERIFICATION_CODE: 400,
  VERIFICATION_CODE_EXPIRED: 400,

  // 业务相关
  INVALID_PARAMS: 400,
  RESOURCE_NOT_FOUND: 404,
  PERMISSION_DENIED: 403,
  SERVER_ERROR: 500,
};

// 错误消息
export const ERROR_MESSAGES = {
  [ERROR_CODES.AUTH_REQUIRED]: '请先登录',
  [ERROR_CODES.INVALID_TOKEN]: '无效的令牌',
  [ERROR_CODES.TOKEN_EXPIRED]: '令牌已过期',
  [ERROR_CODES.INVALID_CREDENTIALS]: '用户名或密码错误',
  [ERROR_CODES.USER_NOT_FOUND]: '用户不存在',
  [ERROR_CODES.USER_ALREADY_EXISTS]: '用户已存在',
  [ERROR_CODES.INVALID_VERIFICATION_CODE]: '验证码错误',
  [ERROR_CODES.VERIFICATION_CODE_EXPIRED]: '验证码已过期',
  [ERROR_CODES.INVALID_PARAMS]: '参数错误',
  [ERROR_CODES.RESOURCE_NOT_FOUND]: '资源不存在',
  [ERROR_CODES.PERMISSION_DENIED]: '权限不足',
  [ERROR_CODES.SERVER_ERROR]: '服务器错误',

  // 网络错误
  NETWORK_ERROR: '网络连接失败，请检查网络设置',
  TIMEOUT_ERROR: '请求超时，请稍后重试',
  CONNECTION_ERROR: '连接服务器失败，请稍后重试',
  FORBIDDEN: '您没有权限执行此操作',
  NOT_FOUND: '请求的资源不存在',
};
