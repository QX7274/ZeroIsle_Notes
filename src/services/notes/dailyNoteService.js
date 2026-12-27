/**
 * 每日笔记（Daily Note）与闪念速记服务。
 *
 * 设计目标：
 * - 今日笔记以本地日期 `YYYY-MM-DD` 为标题，自动生成带模板的 Markdown；
 * - 「闪念速记」把内容追加到今日笔记的「## 今日速记」小节，不打断当前页面；
 * - 统一走 notesApi.createNote / updateNote，自动获得 owner、离线队列、上行与搜索索引；
 * - 查找时按当前账号隔离，避免多账号共用设备时把内容写进别人的日记。
 */
import notesApi from '../api/notesApi';
import realmService from '../database/realmService';
import { getCurrentSyncUserId, isOwnedByUser } from '../sync/syncOwner';
import AsyncStorage from '@react-native-async-storage/async-storage';

export const DAILY_NOTE_HEADING = '今日速记';
export const DAILY_TEMPLATE_STORAGE_KEY = '@zeroisle/daily_note_template_v1';
export const MAX_DAILY_TEMPLATE_LENGTH = 20000;

export const DEFAULT_DAILY_NOTE_TEMPLATE = `# {{title}} {{weekday}}

## {{quickHeading}}

## 今日待办

- [ ]
`;

/** 读取用户自定义的每日笔记模板；未设置/读取失败时回退默认模板。 */
export const loadDailyNoteTemplate = async (storage = AsyncStorage) => {
  try {
    if (!storage || typeof storage.getItem !== 'function') {
      return DEFAULT_DAILY_NOTE_TEMPLATE;
    }
    const raw = await storage.getItem(DAILY_TEMPLATE_STORAGE_KEY);
    const text = typeof raw === 'string' ? raw.trim() : '';
    if (!text) {
      return DEFAULT_DAILY_NOTE_TEMPLATE;
    }
    return text.slice(0, MAX_DAILY_TEMPLATE_LENGTH);
  } catch (error) {
    return DEFAULT_DAILY_NOTE_TEMPLATE;
  }
};

/** 保存每日笔记模板（校验非空与长度；存储失败返回 false）。 */
export const saveDailyNoteTemplate = async (template, storage = AsyncStorage) => {
  const text = String(template === null || template === undefined ? '' : template).trim();
  if (!text) {
    throw new Error('模板内容不能为空');
  }
  if (text.length > MAX_DAILY_TEMPLATE_LENGTH) {
    throw new Error(`模板内容不能超过 ${MAX_DAILY_TEMPLATE_LENGTH} 个字符`);
  }
  try {
    if (!storage || typeof storage.setItem !== 'function') {
      return false;
    }
    await storage.setItem(DAILY_TEMPLATE_STORAGE_KEY, text);
    return true;
  } catch (error) {
    return false;
  }
};

/** 恢复默认模板。 */
export const resetDailyNoteTemplate = async (storage = AsyncStorage) => {
  try {
    if (!storage) {
      return false;
    }
    if (typeof storage.removeItem === 'function') {
      await storage.removeItem(DAILY_TEMPLATE_STORAGE_KEY);
    } else if (typeof storage.setItem === 'function') {
      await storage.setItem(DAILY_TEMPLATE_STORAGE_KEY, '');
    }
    return true;
  } catch (error) {
    return false;
  }
};

const WEEKDAYS = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];

const pad2 = value => String(value).padStart(2, '0');

/** 本地日期键 YYYY-MM-DD（不经过 UTC，避免凌晨日期错位）。 */
export const formatDateKey = (now = new Date()) => {
  const date = now instanceof Date ? now : new Date(now);
  if (Number.isNaN(date.getTime())) {
    return formatDateKey(new Date());
  }
  return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}`;
};

export const formatWeekday = (now = new Date()) => {
  const date = now instanceof Date ? now : new Date(now);
  return WEEKDAYS[Number.isNaN(date.getTime()) ? new Date().getDay() : date.getDay()];
};

export const formatTime = (now = new Date()) => {
  const date = now instanceof Date ? now : new Date(now);
  if (Number.isNaN(date.getTime())) {
    return '';
  }
  return `${pad2(date.getHours())}:${pad2(date.getMinutes())}`;
};

/** 今日笔记标题：日期键（稳定、可排序、可被双链引用）。 */
export const buildDailyNoteTitle = (now = new Date()) => formatDateKey(now);

/** 渲染每日模板变量：{{date}} {{time}} {{weekday}} {{title}} {{quickHeading}}。 */
export const renderDailyNoteTemplate = (
  template = DEFAULT_DAILY_NOTE_TEMPLATE,
  { now = new Date() } = {},
) => {
  const source = typeof template === 'string' && template.trim()
    ? template
    : DEFAULT_DAILY_NOTE_TEMPLATE;
  const title = buildDailyNoteTitle(now);
  return source
    .replace(/\{\{date\}\}/g, title)
    .replace(/\{\{time\}\}/g, formatTime(now))
    .replace(/\{\{weekday\}\}/g, formatWeekday(now))
    .replace(/\{\{title\}\}/g, title)
    .replace(/\{\{quickHeading\}\}/g, DAILY_NOTE_HEADING);
};

/** 单条速记的 Markdown 列表行（多行输入缩进为同级内容）。 */
export const buildQuickCaptureLine = (text, now = new Date()) => {
  const clean = String(text === null || text === undefined ? '' : text)
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n')
    .trim();
  if (!clean) {
    return '';
  }
  const indented = clean.replace(/\n/g, '\n  ');
  return `- ${formatTime(now)} ${indented}`;
};

const normalizeLineEndings = value => String(value || '').replace(/\r\n/g, '\n').replace(/\r/g, '\n');

/**
 * 把速记追加到「## 今日速记」小节末尾；没有该小节时自动补建。
 * @param {string} existingContent
 * @param {string} text
 * @param {Date} [now]
 */
export const appendQuickCapture = (existingContent, text, now = new Date()) => {
  const line = buildQuickCaptureLine(text, now);
  const source = normalizeLineEndings(existingContent);
  if (!line) {
    return source;
  }
  const headingPattern = new RegExp(`^##\\s+(${DAILY_NOTE_HEADING}|速记)\\s*$`, 'm');
  const headingMatch = headingPattern.exec(source);

  if (!headingMatch) {
    const base = source.replace(/\s+$/, '');
    return `${base ? `${base}\n\n` : ''}## ${DAILY_NOTE_HEADING}\n\n${line}`;
  }

  const headingEnd = headingMatch.index + headingMatch[0].length;
  const remainder = source.slice(headingEnd);
  const nextHeadingMatch = /\n##\s/.exec(remainder);
  const sectionBodyRaw = nextHeadingMatch
    ? remainder.slice(0, nextHeadingMatch.index)
    : remainder;
  const after = nextHeadingMatch ? remainder.slice(nextHeadingMatch.index) : '';
  const before = source.slice(0, headingEnd).replace(/\s+$/, '');
  const sectionBody = sectionBodyRaw.replace(/^\n+/, '').replace(/\s+$/, '');
  const nextBody = sectionBody ? `${sectionBody}\n${line}` : line;
  const afterClean = after.replace(/^\n+/, '');

  if (afterClean) {
    return `${before}\n\n${nextBody}\n\n${afterClean}`;
  }
  return `${before}\n\n${nextBody}`;
};

const resolveCreatedData = created => (created && created.data ? created.data : created);

const resolveNoteId = note => {
  if (!note) {
    return null;
  }
  const id = note._id !== undefined && note._id !== null ? note._id : note.id;
  return id === undefined || id === null || id === '' ? null : String(id);
};

const toPlainNote = note => {
  if (!note) {
    return note;
  }
  if (typeof note.toJSON === 'function') {
    return note.toJSON();
  }
  if (typeof note === 'object' && typeof note.snapshot === 'function') {
    return note.snapshot();
  }
  return { ...note };
};

/**
 * 查找当前账号的今日笔记（按标题 + owner 过滤；已删除不算）。
 * Realm 查询失败时返回 null，由调用方决定创建或报错。
 */
export const findDailyNote = (realm, title, { ownerId } = {}) => {
  if (!realm || typeof realm.objects !== 'function' || !title) {
    return null;
  }
  let candidates = [];
  try {
    const collection = realm.objects('Note');
    let filtered = collection;
    if (collection && typeof collection.filtered === 'function') {
      try {
        filtered = collection.filtered('title == $0 AND is_deleted == false', title);
      } catch (error) {
        filtered = collection;
      }
    }
    candidates = Array.from(filtered || []);
  } catch (error) {
    return null;
  }

  return (
    candidates.find(note => {
      if (!note || note.is_deleted === true) {
        return false;
      }
      if (String(note.title || '').trim() !== title) {
        return false;
      }
      return isOwnedByUser(note, ownerId || null);
    }) || null
  );
};

const resolveOwnerId = async getOwnerId => {
  try {
    const value = await getOwnerId();
    return value ? String(value) : null;
  } catch (error) {
    return null;
  }
};

/**
 * 打开或创建今日笔记。
 * @param {Object} [options]
 * @param {Date} [options.now]
 * @param {string} [options.template]
 * @param {Object} [options.api]
 * @param {Function} [options.realmProvider]
 * @param {Function} [options.getOwnerId]
 */
export const openOrCreateDailyNote = async ({
  now = new Date(),
  template,
  api = notesApi,
  realmProvider = () => realmService.getRealm(),
  getOwnerId = getCurrentSyncUserId,
} = {}) => {
  const title = buildDailyNoteTitle(now);
  const templateSource =
    template === undefined || template === null
      ? await loadDailyNoteTemplate()
      : template;
  const ownerId = await resolveOwnerId(getOwnerId);
  let realm = null;
  try {
    realm = await realmProvider();
  } catch (error) {
    realm = null;
  }
  const existing = realm ? findDailyNote(realm, title, { ownerId }) : null;
  if (existing) {
    return {
      id: resolveNoteId(existing),
      title: existing.title || title,
      note: toPlainNote(existing),
      created: false,
      content: existing.content || '',
    };
  }

  const content = renderDailyNoteTemplate(templateSource, { now });
  const created = await api.createNote({
    title,
    content,
    type: 'markdown',
    noteType: 'markdown',
    tags: [],
  });
  const data = resolveCreatedData(created);
  const id = resolveNoteId(data);
  if (!id) {
    throw new Error('创建今日笔记失败：服务未返回笔记 ID');
  }
  return {
    id,
    title: data.title || title,
    note: data,
    created: true,
    content: data.content !== undefined ? data.content : content,
  };
};

/**
 * 闪念速记：追加到今日笔记（不存在则创建），返回更新后的笔记数据。
 */
export const captureQuickNote = async (
  text,
  {
    now = new Date(),
    template,
    api = notesApi,
    realmProvider = () => realmService.getRealm(),
    getOwnerId = getCurrentSyncUserId,
  } = {},
) => {
  const line = buildQuickCaptureLine(text, now);
  if (!line) {
    throw new Error('请输入要记录的内容');
  }
  const title = buildDailyNoteTitle(now);
  const templateSource =
    template === undefined || template === null
      ? await loadDailyNoteTemplate()
      : template;
  const ownerId = await resolveOwnerId(getOwnerId);
  let realm = null;
  try {
    realm = await realmProvider();
  } catch (error) {
    realm = null;
  }
  const existing = realm ? findDailyNote(realm, title, { ownerId }) : null;

  if (existing) {
    const existingId = resolveNoteId(existing);
    const nextContent = appendQuickCapture(existing.content || '', text, now);
    const updated = await api.updateNote(existingId, { content: nextContent });
    const data = resolveCreatedData(updated) || { ...toPlainNote(existing), content: nextContent };
    const note = {
      ...toPlainNote(existing),
      ...data,
      _id: resolveNoteId(data) || existingId,
      id: resolveNoteId(data) || existingId,
      content: nextContent,
      title: data.title || existing.title || title,
    };
    return {
      id: existingId,
      title: note.title,
      note,
      created: false,
      updated: true,
      content: nextContent,
    };
  }

  const content = appendQuickCapture(
    renderDailyNoteTemplate(templateSource, { now }),
    text,
    now,
  );
  const created = await api.createNote({
    title,
    content,
    type: 'markdown',
    noteType: 'markdown',
    tags: [],
  });
  const data = resolveCreatedData(created);
  const id = resolveNoteId(data);
  if (!id) {
    throw new Error('记录速记失败：服务未返回笔记 ID');
  }
  return {
    id,
    title: data.title || title,
    note: { ...data, _id: id, id },
    created: true,
    updated: false,
    content: data.content !== undefined ? data.content : content,
  };
};

export default {
  DEFAULT_DAILY_NOTE_TEMPLATE,
  DAILY_NOTE_HEADING,
  DAILY_TEMPLATE_STORAGE_KEY,
  loadDailyNoteTemplate,
  saveDailyNoteTemplate,
  resetDailyNoteTemplate,
  formatDateKey,
  formatWeekday,
  formatTime,
  buildDailyNoteTitle,
  renderDailyNoteTemplate,
  buildQuickCaptureLine,
  appendQuickCapture,
  findDailyNote,
  openOrCreateDailyNote,
  captureQuickNote,
};
