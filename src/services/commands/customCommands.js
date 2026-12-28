/**
 * 自定义模板命令（用户自定义的「一键生成笔记」命令）。
 *
 * 用户可以定义标题、说明、Markdown 模板与标签，命令面板会把它与内置命令一并检索；
 * 执行时按模板变量渲染并走统一的 createBlankTextNote 写入路径（owner/离线队列/索引）。
 */
import AsyncStorage from '@react-native-async-storage/async-storage';

export const CUSTOM_COMMANDS_STORAGE_KEY = '@zeroisle/custom_commands_v1';
export const MAX_CUSTOM_COMMANDS = 30;
export const CUSTOM_COMMAND_ACTION_TYPES = Object.freeze({
  template: '新建笔记模板',
  search: '打开搜索（预填关键词）',
});
const MAX_TITLE_LENGTH = 60;
const MAX_SUBTITLE_LENGTH = 120;
const MAX_CONTENT_LENGTH = 20000;
const MAX_QUERY_LENGTH = 200;

export const normalizeCustomTags = input => {
  if (Array.isArray(input)) {
    return Array.from(
      new Set(
        input
          .map(tag => String(tag == null ? '' : tag).trim().replace(/^#+/, ''))
          .filter(Boolean),
      ),
    ).slice(0, 20);
  }
  return Array.from(
    new Set(
      String(input == null ? '' : input)
        .split(/[,，、\s]+/)
        .map(tag => tag.trim().replace(/^#+/, ''))
        .filter(Boolean),
    ),
  ).slice(0, 20);
};

export const normalizeCustomKeywords = input => {
  if (Array.isArray(input)) {
    return Array.from(
      new Set(
        input
          .map(item => String(item == null ? '' : item).trim())
          .filter(Boolean),
      ),
    ).slice(0, 20);
  }
  return Array.from(
    new Set(
      String(input == null ? '' : input)
        .split(/[,，、\n]+/)
        .map(item => item.trim())
        .filter(Boolean),
    ),
  ).slice(0, 20);
};

/**
 * 校验并归一化用户输入；失败抛出中文错误供表单展示。
 */
export const normalizeCustomCommandInput = input => {
  const raw = input && typeof input === 'object' ? input : {};
  const actionType = raw.actionType === 'search' ? 'search' : 'template';
  const title = String(raw.title == null ? '' : raw.title).trim();
  const content = String(raw.content == null ? '' : raw.content);
  const query = String(raw.query == null ? '' : raw.query).trim().slice(0, MAX_QUERY_LENGTH);
  if (!title) {
    throw new Error('命令标题不能为空');
  }
  if (title.length > MAX_TITLE_LENGTH) {
    throw new Error(`命令标题不能超过 ${MAX_TITLE_LENGTH} 个字符`);
  }
  if (actionType === 'search') {
    if (!query) {
      throw new Error('搜索关键词不能为空');
    }
  } else if (!content.trim()) {
    throw new Error('模板内容不能为空');
  }
  const defaultSubtitle =
    actionType === 'search' ? `打开搜索：${query}` : '自定义模板命令';
  const subtitle = String(raw.subtitle == null ? '' : raw.subtitle)
    .trim()
    .slice(0, MAX_SUBTITLE_LENGTH) || defaultSubtitle;
  return {
    title,
    subtitle,
    actionType,
    query,
    content: actionType === 'search' ? '' : content.slice(0, MAX_CONTENT_LENGTH),
    tags: actionType === 'search' ? [] : normalizeCustomTags(raw.tags),
    keywords: normalizeCustomKeywords(raw.keywords),
  };
};

const parseRecords = raw => {
  if (!raw) {
    return [];
  }
  try {
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) {
      return [];
    }
    const records = [];
    parsed.forEach(item => {
      if (!item || typeof item !== 'object') {
        return;
      }
      try {
        const normalized = normalizeCustomCommandInput(item);
        const id = String(item.id || '').trim();
        if (id) {
          records.push({ id, ...normalized });
        }
      } catch (error) {
        // 跳过损坏/不合法的单条记录，不影响其余自定义命令。
      }
    });
    return records.slice(0, MAX_CUSTOM_COMMANDS);
  } catch (error) {
    return [];
  }
};

export const loadCustomCommandRecords = async (storage = AsyncStorage) => {
  try {
    if (!storage || typeof storage.getItem !== 'function') {
      return [];
    }
    return parseRecords(await storage.getItem(CUSTOM_COMMANDS_STORAGE_KEY));
  } catch (error) {
    return [];
  }
};

export const saveCustomCommandRecords = async (records, storage = AsyncStorage) => {
  try {
    if (!storage || typeof storage.setItem !== 'function') {
      return false;
    }
    const safe = Array.isArray(records) ? records.slice(0, MAX_CUSTOM_COMMANDS) : [];
    await storage.setItem(CUSTOM_COMMANDS_STORAGE_KEY, JSON.stringify(safe));
    return true;
  } catch (error) {
    return false;
  }
};

const makeId = now => `custom-${Number(now) || Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

/**
 * 新增或更新一条自定义命令（纯函数，返回新数组）。
 * @param {Array<Object>} records
 * @param {Object} input { id?, title, subtitle?, content, tags?, keywords? }
 * @param {{ now?: number, id?: string }} [options]
 */
export const upsertCustomCommandRecord = (records, input, options = {}) => {
  const list = Array.isArray(records) ? [...records] : [];
  const normalized = normalizeCustomCommandInput(input);
  const explicitId = String(options.id || (input && input.id) || '').trim();
  if (explicitId) {
    const index = list.findIndex(record => record.id === explicitId);
    if (index >= 0) {
      list[index] = { ...list[index], ...normalized, id: explicitId };
      return { records: list, record: list[index], updated: true };
    }
  }
  if (list.length >= MAX_CUSTOM_COMMANDS) {
    throw new Error(`自定义命令最多 ${MAX_CUSTOM_COMMANDS} 条`);
  }
  const record = {
    id: explicitId || makeId(options.now || Date.now()),
    ...normalized,
  };
  list.push(record);
  return { records: list, record, updated: false };
};

export const removeCustomCommandRecord = (records, id) => {
  const list = Array.isArray(records) ? records : [];
  return list.filter(record => record.id !== String(id));
};

/**
 * 转为命令面板可消费的命令对象（与 BUILT_IN_COMMANDS 同构）。
 */
export const buildCustomPaletteCommands = (records, options = {}) => {
  const list = Array.isArray(records) ? records : [];
  return list.map((record, index) => {
    const isSearch = record.actionType === 'search';
    const action = isSearch
      ? {
          type: 'open-search',
          query: String(record.query || ''),
        }
      : {
          type: 'create-note-from-template',
          template: {
            id: record.id,
            title: record.title,
            content: record.content,
            tags: record.tags || [],
          },
        };
    return {
      id: `custom:${record.id}`,
      title: record.title,
      subtitle:
        record.subtitle || (isSearch ? `打开搜索：${record.query || ''}` : '自定义模板命令'),
      icon: isSearch ? 'search-outline' : 'flash-outline',
      category: 'custom',
      action,
      keywords: [
        '自定义',
        'custom',
        isSearch ? '搜索' : '模板',
        ...(record.keywords || []),
        ...(record.tags || []),
        ...(isSearch ? [record.query || ''] : []),
      ],
      order: 500 + index + (options.orderOffset || 0),
    };
  });
};

export default {
  CUSTOM_COMMANDS_STORAGE_KEY,
  MAX_CUSTOM_COMMANDS,
  CUSTOM_COMMAND_ACTION_TYPES,
  normalizeCustomTags,
  normalizeCustomKeywords,
  normalizeCustomCommandInput,
  loadCustomCommandRecords,
  saveCustomCommandRecords,
  upsertCustomCommandRecord,
  removeCustomCommandRecord,
  buildCustomPaletteCommands,
};
