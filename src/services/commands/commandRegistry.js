/**
 * 全局命令面板注册表（纯数据 + 纯函数）。
 *
 * 把散落在首页头部和设置里的常用动作收敛为可搜索、可排序、可扩展的命令：
 * - 命令只声明「做什么」（action），由 Host 页面统一执行导航/副作用；
 * - `filterCommands` 做大小写不敏感的多词 AND 匹配与前缀/标题优先排序；
 * - 便于单测、硬件键盘与后续自定义命令（用户自定义快捷指令）复用。
 */

export const COMMAND_CATEGORIES = {
  create: '新建',
  view: '视图',
  navigate: '跳转',
  settings: '设置',
  custom: '自定义',
};

const command = (
  id,
  title,
  subtitle,
  icon,
  category,
  action,
  keywords = [],
  order = 100,
) => ({
  id,
  title,
  subtitle,
  icon,
  category,
  action,
  keywords,
  order,
});

export const BUILT_IN_COMMANDS = [
  // 新建 / 捕获
  command(
    'create-text-note',
    '新建文本笔记',
    '立即创建并打开空白 Markdown 笔记',
    'create-outline',
    'create',
    { type: 'handler', handler: 'createTextNote' },
    ['new note', '新建', '写笔记', 'markdown', '空白笔记'],
    10,
  ),
  command(
    'create-handwritten-note',
    '新建手写笔记',
    '选择纸张样式后创建分页手写笔记',
    'hand-left-outline',
    'create',
    { type: 'handler', handler: 'createHandwrittenNote' },
    ['手写', '分页', '纸张', 'handwriting', 'paper'],
    20,
  ),
  command(
    'create-from-template',
    '从模板新建笔记',
    '会议纪要 / 待办清单 / 日记 / 自定义模板',
    'albums-outline',
    'create',
    { type: 'handler', handler: 'openTemplatePicker' },
    ['模板', 'template', '会议纪要', '日记', 'todo'],
    30,
  ),
  command(
    'open-daily-note',
    '打开今日笔记',
    '按日期自动整理当天速记与待办',
    'today-outline',
    'create',
    { type: 'handler', handler: 'openDailyNote' },
    ['daily', 'daily note', '日记', 'journal', 'today', '今日', '今天'],
    40,
  ),
  command(
    'quick-capture',
    '闪念速记',
    '把想法追加到今日笔记，不打断当前工作',
    'flash-outline',
    'create',
    { type: 'handler', handler: 'openQuickCapture' },
    ['速记', 'capture', 'inbox', '灵感', '想法', 'quick'],
    50,
  ),
  command(
    'create-from-clipboard',
    '从剪贴板新建笔记',
    '读取剪贴板文本并创建一篇新笔记',
    'clipboard-outline',
    'create',
    { type: 'handler', handler: 'createFromClipboard' },
    ['剪贴板', 'clipboard', '粘贴', 'paste', '剪藏'],
    55,
  ),
  command(
    'create-canvas',
    '新建画布',
    '打开无限画布样式选择',
    'grid-outline',
    'create',
    { type: 'handler', handler: 'createCanvas' },
    ['画布', 'canvas', '白板', 'whiteboard'],
    60,
  ),
  command(
    'create-reminder',
    '新建提醒',
    '创建带时间与重复规则的事项提醒',
    'notifications-outline',
    'create',
    { type: 'home-route', route: 'AddReminder' },
    ['提醒', 'reminder', 'todo', '待办', '日程'],
    70,
  ),
  command(
    'open-search',
    '高级搜索',
    '搜索历史、过滤条件与 tag:/linked-to: 语法',
    'search-outline',
    'navigate',
    { type: 'home-route', route: 'Search' },
    ['搜索', 'search', '高级搜索', '语法', '筛选'],
    80,
  ),
  command(
    'open-voice-search',
    '语音搜索',
    '用语音输入关键词检索笔记',
    'mic-outline',
    'navigate',
    { type: 'home-route', route: 'VoiceSearch' },
    ['语音', 'voice', '听写', '说话'],
    90,
  ),
  // 首页视图
  command(
    'view-favorite',
    '查看收藏笔记',
    '切换到「收藏」视图',
    'star-outline',
    'view',
    { type: 'home-filter', filter: 'favorite' },
    ['收藏', 'favorite', '星标', '喜欢'],
    100,
  ),
  command(
    'view-archived',
    '查看归档笔记',
    '切换到「归档」视图',
    'archive-outline',
    'view',
    { type: 'home-filter', filter: 'archived' },
    ['归档', 'archive'],
    110,
  ),
  command(
    'view-unsynced',
    '查看未同步笔记',
    '查看尚未完成上行的本地笔记',
    'cloud-offline-outline',
    'view',
    { type: 'home-filter', filter: 'unsynced' },
    ['未同步', 'unsynced', '离线', 'sync', '待同步'],
    120,
  ),
  command(
    'view-all',
    '查看全部笔记',
    '返回首页默认「全部」视图',
    'list-outline',
    'view',
    { type: 'home-filter', filter: 'all' },
    ['全部', 'all', '首页'],
    130,
  ),
  // 组织 / 浏览
  command(
    'open-tags',
    '标签管理',
    '查看与整理全部标签',
    'pricetags-outline',
    'navigate',
    { type: 'home-route', route: 'Tags' },
    ['标签', 'tag', 'tags'],
    140,
  ),
  command(
    'open-categories',
    '分类管理',
    '管理笔记分类与层级',
    'folder-open-outline',
    'navigate',
    { type: 'home-route', route: 'Category' },
    ['分类', 'category', '文件夹'],
    150,
  ),
  command(
    'open-trash',
    '最近删除',
    '恢复或彻底删除回收站笔记',
    'trash-outline',
    'navigate',
    { type: 'home-route', route: 'Trash' },
    ['回收站', '删除', 'trash', '恢复'],
    160,
  ),
  command(
    'open-canvas-library',
    '画布库',
    '管理全部无限画布',
    'layers-outline',
    'navigate',
    { type: 'home-route', route: 'CanvasLibrary' },
    ['画布库', 'canvas', '白板'],
    170,
  ),
  command(
    'open-knowledge-graph',
    '知识图谱',
    '查看笔记与知识节点关系图',
    'git-network-outline',
    'navigate',
    { type: 'home-route', route: 'KnowledgeGraph' },
    ['图谱', 'graph', '知识', '关联'],
    180,
  ),
  command(
    'open-mindmap',
    '思维导图',
    '打开思维导图列表与模板',
    'git-branch-outline',
    'navigate',
    { type: 'home-route', route: 'MindMap' },
    ['导图', 'mindmap', '脑图'],
    190,
  ),
  command(
    'open-link-graph',
    '双向链接图谱',
    '查看笔记引用关系、核心枢纽与未解析链接',
    'git-network-outline',
    'navigate',
    { type: 'home-route', route: 'NoteLinkGraph' },
    ['链接图谱', '双链', '引用', 'link graph', '图谱'],
    195,
  ),
  command(
    'open-flashcards',
    '闪卡复习',
    '用间隔重复复习笔记中的问答卡片',
    'school-outline',
    'navigate',
    { type: 'tab-route', tab: 'Profile', route: 'Flashcards' },
    ['闪卡', '复习', '间隔重复', 'srs', 'flashcard', '记忆'],
    196,
  ),
  command(
    'open-ai-assistant',
    'AI 助手',
    '打开 AI 对话、写作与总结',
    'sparkles-outline',
    'navigate',
    { type: 'tab', tab: 'AIAssistant' },
    ['ai', '助手', 'chat', '对话', '写作'],
    200,
  ),
  command(
    'open-community',
    '社区',
    '浏览社区动态与搜索帖子',
    'chatbubbles-outline',
    'navigate',
    { type: 'tab', tab: 'CommunityStack' },
    ['社区', 'community', '帖子', '动态'],
    210,
  ),
  command(
    'open-reminders',
    '提醒列表',
    '查看全部提醒与重复事项',
    'timer-outline',
    'navigate',
    { type: 'tab-route', tab: 'Profile', route: 'Reminder' },
    ['提醒', 'reminders', '日程'],
    220,
  ),
  command(
    'open-groups',
    '群组与共享',
    '查看群组、邀请与共享空间',
    'people-outline',
    'navigate',
    { type: 'tab-route', tab: 'Profile', route: 'Groups' },
    ['群组', 'groups', '共享', '协作'],
    230,
  ),
  // 设置
  command(
    'settings-all',
    '全部设置',
    '打开个人中心设置页',
    'settings-outline',
    'settings',
    { type: 'tab-route', tab: 'Profile', route: 'Settings' },
    ['设置', 'settings'],
    240,
  ),
  command(
    'settings-theme',
    '主题设置',
    '切换浅色/深色与主题方案',
    'color-palette-outline',
    'settings',
    { type: 'tab-route', tab: 'Profile', route: 'ThemeSettings' },
    ['主题', 'theme', '深色', '暗色', '外观'],
    250,
  ),
  command(
    'settings-font',
    '字体设置',
    '调整字号与字体缩放',
    'text-outline',
    'settings',
    { type: 'tab-route', tab: 'Profile', route: 'FontSettings' },
    ['字体', 'font', '字号'],
    260,
  ),
  command(
    'settings-sync',
    '同步设置',
    '查看同步状态与冲突选项',
    'sync-outline',
    'settings',
    { type: 'tab-route', tab: 'Profile', route: 'SyncSettings' },
    ['同步', 'sync', '冲突'],
    270,
  ),
  command(
    'settings-backup',
    '备份中心',
    '创建、恢复与删除本地备份',
    'download-outline',
    'settings',
    { type: 'tab-route', tab: 'Profile', route: 'BackupCenter' },
    ['备份', 'backup', '恢复', 'restore'],
    280,
  ),
  command(
    'settings-offline',
    '离线数据',
    '查看本地存储占用与离线内容',
    'cloud-outline',
    'settings',
    { type: 'tab-route', tab: 'Profile', route: 'OfflineData' },
    ['离线', 'offline', '存储', '缓存'],
    290,
  ),
  command(
    'settings-security',
    '安全与隐私',
    '应用锁、生物识别与安全选项',
    'shield-checkmark-outline',
    'settings',
    { type: 'tab-route', tab: 'Profile', route: 'SecuritySettings' },
    ['安全', 'security', '隐私', '应用锁'],
    300,
  ),
  command(
    'settings-encryption',
    '笔记加密与恢复码',
    '管理端到端加密密钥与恢复码',
    'key-outline',
    'settings',
    { type: 'tab-route', tab: 'Profile', route: 'NoteEncryption' },
    ['加密', 'encryption', '恢复码', '密钥'],
    310,
  ),
  command(
    'settings-notifications',
    '通知设置',
    '管理提醒与社区通知偏好',
    'notifications-circle-outline',
    'settings',
    { type: 'tab-route', tab: 'Profile', route: 'NotificationSettings' },
    ['通知', 'notification', '推送'],
    320,
  ),
  command(
    'settings-ai',
    'AI 助手设置',
    '配置模型、服务地址与隐私选项',
    'hardware-chip-outline',
    'settings',
    { type: 'tab-route', tab: 'Profile', route: 'AIAssistantSettings' },
    ['ai', '模型', 'api', '设置'],
    330,
  ),
  command(
    'settings-about',
    '关于零屿笔记',
    '版本信息、协议与帮助',
    'information-circle-outline',
    'settings',
    { type: 'tab-route', tab: 'Profile', route: 'About' },
    ['关于', 'about', '版本', '帮助'],
    340,
  ),
  command(
    'settings-daily-template',
    '每日笔记模板',
    '编辑今日笔记的默认 Markdown 模板与变量',
    'today-outline',
    'settings',
    { type: 'tab-route', tab: 'Profile', route: 'TemplateSettings' },
    ['模板', '每日笔记', 'daily template', '日记模板'],
    341,
  ),
  command(
    'settings-custom-commands',
    '自定义命令',
    '把常用 Markdown 模板保存为一键命令',
    'flash-outline',
    'settings',
    { type: 'tab-route', tab: 'Profile', route: 'CommandSettings' },
    ['自定义命令', 'custom command', '模板命令', '快捷指令'],
    342,
  ),
  command(
    'settings-data-portability',
    '全量归档与迁移',
    '导出 JSON/ZIP 归档；导入零屿/Obsidian/Notion 数据',
    'import-export',
    'settings',
    { type: 'tab-route', tab: 'Profile', route: 'DataPortability' },
    ['归档', '导出', '导入', '迁移', 'archive', 'export', 'import'],
    343,
  ),
];

const normalizeText = value =>
  String(value === null || value === undefined ? '' : value)
    .normalize('NFKC')
    .toLowerCase()
    .trim();

const isSubsequence = (text, query) => {
  if (!query) {
    return false;
  }
  let index = 0;
  for (let i = 0; i < text.length && index < query.length; i += 1) {
    if (text[i] === query[index]) {
      index += 1;
    }
  }
  return index === query.length;
};

const scoreTerm = (item, term) => {
  const title = normalizeText(item.title);
  const subtitle = normalizeText(item.subtitle);
  const category = normalizeText(
    COMMAND_CATEGORIES[item.category] || item.category || '',
  );
  const keywords = (item.keywords || []).map(normalizeText);
  const id = normalizeText(item.id);

  if (title === term) {
    return 120;
  }
  if (title.startsWith(term)) {
    return 90;
  }
  if (title.includes(term)) {
    return 70;
  }
  if (keywords.some(keyword => keyword === term)) {
    return 60;
  }
  if (keywords.some(keyword => keyword.includes(term))) {
    return 45;
  }
  if (id.includes(term)) {
    return 40;
  }
  if (category === term) {
    return 35;
  }
  if (subtitle.includes(term)) {
    return 25;
  }
  if (title && isSubsequence(title, term)) {
    return 15;
  }
  return 0;
};

/**
 * 过滤并按相关度排序命令。
 * 多词查询按 AND 语义：每个词都必须命中命令的某个字段。
 *
 * @param {Array<Object>} commands
 * @param {string} query
 * @returns {Array<Object>}
 */
export const filterCommands = (commands = [], query = '') => {
  const list = Array.isArray(commands) ? commands : [];
  const normalizedQuery = normalizeText(query).replace(/\s+/g, ' ');
  if (!normalizedQuery) {
    return [...list].sort((a, b) => (a.order || 0) - (b.order || 0));
  }
  const terms = normalizedQuery.split(' ').filter(Boolean);
  const scored = [];
  list.forEach((item, index) => {
    let total = 0;
    for (let i = 0; i < terms.length; i += 1) {
      const score = scoreTerm(item, terms[i]);
      if (score <= 0) {
        return;
      }
      total += score;
    }
    scored.push({ item, score: total, index });
  });
  scored.sort((a, b) => {
    if (b.score !== a.score) {
      return b.score - a.score;
    }
    const orderDiff = (a.item.order || 0) - (b.item.order || 0);
    return orderDiff !== 0 ? orderDiff : a.index - b.index;
  });
  return scored.map(entry => entry.item);
};

export const findCommandById = (id, commands = BUILT_IN_COMMANDS) =>
  (Array.isArray(commands) ? commands : []).find(item => item.id === id) || null;

export default {
  COMMAND_CATEGORIES,
  BUILT_IN_COMMANDS,
  filterCommands,
  findCommandById,
};
