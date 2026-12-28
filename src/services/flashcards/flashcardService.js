/**
 * 本地闪卡与间隔重复（SRS）服务。
 *
 * - 卡片来源：手写新增，或从笔记正文解析 `问题::答案` 与 `Q: 问题 / A: 答案`（跳过代码块/行内代码）；
 * - 调度：简化 SM-2（ease 1.3~2.8；忘记后 10 分钟重来；否则 1 天 / 6 天 / interval × ease）；
 * - 存储：AsyncStorage（`@zeroisle/flashcards_v1`），不依赖 Realm schema 迁移；
 * - 所有纯函数可单测，存储异常静默降级不阻断页面渲染。
 */
import AsyncStorage from '@react-native-async-storage/async-storage';

export const FLASHCARDS_STORAGE_KEY = '@zeroisle/flashcards_v1';
export const DEFAULT_EASE = 2.5;
export const MIN_EASE = 1.3;
export const MAX_EASE = 2.8;
export const RELEARN_DELAY_MS = 10 * 60 * 1000;
export const DAY_MS = 24 * 60 * 60 * 1000;
export const MAX_CARDS_PER_NOTE = 500;

export const REVIEW_QUALITY = Object.freeze({
  AGAIN: 1,
  HARD: 3,
  GOOD: 4,
  EASY: 5,
});

const clamp = (value, min, max) => Math.max(min, Math.min(max, value));

const hashString = value => {
  let hash = 0x811c9dc5;
  const text = String(value || '');
  for (let i = 0; i < text.length; i += 1) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash.toString(36);
};

const normalizeText = value =>
  String(value === null || value === undefined ? '' : value)
    .replace(/\r\n?/g, '\n')
    .trim();

const toTimestamp = (value, fallback) => {
  if (typeof value === 'number' && Number.isFinite(value)) {
    return value;
  }
  if (value instanceof Date && !Number.isNaN(value.getTime())) {
    return value.getTime();
  }
  const parsed = value ? Date.parse(value) : NaN;
  return Number.isNaN(parsed) ? fallback : parsed;
};

const baseCard = ({
  id,
  front,
  back,
  noteId = null,
  noteTitle = '',
  tags = [],
  now = Date.now(),
}) => ({
  id,
  front,
  back,
  noteId: noteId ? String(noteId) : null,
  noteTitle: String(noteTitle || ''),
  tags: Array.isArray(tags) ? Array.from(new Set(tags.map(String).filter(Boolean))) : [],
  createdAt: now,
  updatedAt: now,
  dueAt: now,
  ease: DEFAULT_EASE,
  intervalDays: 0,
  repetitions: 0,
  lapses: 0,
  lastReviewedAt: null,
});

export const makeFlashcardId = ({ noteId = null, front = '' }) =>
  `fc_${noteId ? String(noteId) : 'manual'}_${hashString(normalizeText(front).toLowerCase())}`;

/**
 * 从 Markdown 文本解析闪卡。
 * 支持：
 * - `问题::答案`（同一行，忽略行内代码中的 `::`）
 * - `Q: 问题` / `问：问题` 下一行 `A: 答案` / `答：答案`
 * 代码围栏内不解析；按问题去重（忽略大小写和首尾空白）。
 */
export const extractFlashcardsFromMarkdown = (
  content,
  { noteId = null, noteTitle = '', now = Date.now() } = {},
) => {
  const source = String(content === null || content === undefined ? '' : content)
    .replace(/\r\n?/g, '\n');
  if (!source.trim()) {
    return [];
  }
  const cards = [];
  const seen = new Set();
  const add = (frontValue, backValue) => {
    if (cards.length >= MAX_CARDS_PER_NOTE) {
      return;
    }
    const front = normalizeText(frontValue);
    const back = normalizeText(backValue);
    if (!front || !back) {
      return;
    }
    const key = front.toLowerCase();
    if (seen.has(key)) {
      return;
    }
    seen.add(key);
    // 清洗行内标记（保留文字内容）
    const cleanFront = front.replace(/^[-*+]\s+/, '').replace(/\*\*/g, '').trim();
    const cleanBack = back.replace(/^[-*+]\s+/, '').replace(/\*\*/g, '').trim();
    if (!cleanFront || !cleanBack) {
      return;
    }
    cards.push(
      baseCard({
        id: makeFlashcardId({ noteId, front: cleanFront }),
        front: cleanFront,
        back: cleanBack,
        noteId,
        noteTitle,
        now,
      }),
    );
  };

  const lines = source.split('\n');
  let fence = null;
  let pendingQuestion = null;
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    const fenceMatch = /^ {0,3}(`{3,}|~{3,})/.exec(line);
    if (fence) {
      if (fenceMatch && fenceMatch[1][0] === fence[0] && fenceMatch[1].length >= fence.length) {
        fence = null;
      }
      continue;
    }
    if (fenceMatch) {
      fence = fenceMatch[1];
      pendingQuestion = null;
      continue;
    }

    const qMatch = /^\s*(?:Q|问)\s*[:：]\s*(.+)$/i.exec(line);
    if (qMatch) {
      pendingQuestion = qMatch[1];
      continue;
    }
    const aMatch = /^\s*(?:A|答)\s*[:：]\s*(.+)$/i.exec(line);
    if (aMatch && pendingQuestion) {
      add(pendingQuestion, aMatch[1]);
      pendingQuestion = null;
      continue;
    }

    // 同一行的 `问题::答案`：用等长空格遮罩行内代码，保持索引不变。
    const masked = line.replace(/`[^`]*`/g, match => ' '.repeat(match.length));
    const separatorIndex = masked.indexOf('::');
    if (separatorIndex > 0) {
      const front = line.slice(0, separatorIndex);
      const back = line.slice(separatorIndex + 2);
      if (front.trim() && back.trim()) {
        add(front, back);
        pendingQuestion = null;
        continue;
      }
    }

    if (line.trim()) {
      pendingQuestion = null;
    }
  }

  return cards;
};

export const parseFlashcardsFromNote = (note, options = {}) => {
  if (!note || typeof note !== 'object') {
    return [];
  }
  const noteId = note._id !== undefined && note._id !== null ? note._id : note.id || null;
  const noteTitle = String(note.title || '').trim();
  return extractFlashcardsFromMarkdown(note.content || '', {
    noteId,
    noteTitle,
    now: options.now || Date.now(),
  });
};

/** 创建手动卡片（校验非空）。 */
export const createManualFlashcard = (
  { front, back, noteId = null, noteTitle = '', tags = [] },
  { now = Date.now(), id } = {},
) => {
  const cleanFront = normalizeText(front);
  const cleanBack = normalizeText(back);
  if (!cleanFront) {
    throw new Error('问题不能为空');
  }
  if (!cleanBack) {
    throw new Error('答案不能为空');
  }
  return baseCard({
    id: id || makeFlashcardId({ noteId, front: `${cleanFront}-${now}-${Math.random()}` }),
    front: cleanFront,
    back: cleanBack,
    noteId,
    noteTitle,
    tags,
    now,
  });
};

const sanitizeStoredCard = raw => {
  if (!raw || typeof raw !== 'object') {
    return null;
  }
  const front = normalizeText(raw.front);
  const back = normalizeText(raw.back);
  const id = String(raw.id || '').trim();
  if (!id || !front || !back) {
    return null;
  }
  const createdAt = toTimestamp(raw.createdAt, Date.now());
  const updatedAt = toTimestamp(raw.updatedAt, createdAt);
  const dueAt = toTimestamp(raw.dueAt, createdAt);
  return {
    id,
    front,
    back,
    noteId: raw.noteId ? String(raw.noteId) : null,
    noteTitle: String(raw.noteTitle || ''),
    tags: Array.isArray(raw.tags) ? raw.tags.map(String).filter(Boolean) : [],
    createdAt,
    updatedAt,
    dueAt,
    ease: clamp(Number(raw.ease) || DEFAULT_EASE, MIN_EASE, MAX_EASE),
    intervalDays: Math.max(0, Number(raw.intervalDays) || 0),
    repetitions: Math.max(0, Number(raw.repetitions) || 0),
    lapses: Math.max(0, Number(raw.lapses) || 0),
    lastReviewedAt:
      raw.lastReviewedAt === null || raw.lastReviewedAt === undefined
        ? null
        : toTimestamp(raw.lastReviewedAt, null),
  };
};

export const parseStoredFlashcards = raw => {
  if (!raw) {
    return [];
  }
  try {
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) {
      return [];
    }
    return parsed.map(sanitizeStoredCard).filter(Boolean);
  } catch (error) {
    return [];
  }
};

export const loadFlashcards = async (storage = AsyncStorage) => {
  try {
    if (!storage || typeof storage.getItem !== 'function') {
      return [];
    }
    return parseStoredFlashcards(await storage.getItem(FLASHCARDS_STORAGE_KEY));
  } catch (error) {
    return [];
  }
};

export const saveFlashcards = async (cards, storage = AsyncStorage) => {
  try {
    if (!storage || typeof storage.setItem !== 'function') {
      return false;
    }
    const safe = (Array.isArray(cards) ? cards : [])
      .map(sanitizeStoredCard)
      .filter(Boolean);
    await storage.setItem(FLASHCARDS_STORAGE_KEY, JSON.stringify(safe));
    return true;
  } catch (error) {
    return false;
  }
};

/**
 * 合并导入的卡片：同 id 保留既有复习进度（due/ease/repetitions 等），只更新正面/背面/来源；
 * 新卡片追加。返回新的卡片数组和计数。
 */
export const upsertFlashcards = (existing, incoming, { now = Date.now() } = {}) => {
  const result = [...(Array.isArray(existing) ? existing : [])];
  const indexById = new Map(result.map((card, index) => [card.id, index]));
  let added = 0;
  let updated = 0;
  (Array.isArray(incoming) ? incoming : []).forEach(raw => {
    const card = sanitizeStoredCard(raw);
    if (!card) {
      return;
    }
    const existingIndex = indexById.get(card.id);
    if (existingIndex === undefined) {
      result.push(card);
      indexById.set(card.id, result.length - 1);
      added += 1;
      return;
    }
    const previous = result[existingIndex];
    const changed =
      previous.front !== card.front ||
      previous.back !== card.back ||
      previous.noteTitle !== card.noteTitle;
    if (changed) {
      result[existingIndex] = {
        ...previous,
        front: card.front,
        back: card.back,
        noteId: card.noteId,
        noteTitle: card.noteTitle,
        tags: card.tags.length ? card.tags : previous.tags,
        updatedAt: now,
      };
      updated += 1;
    }
  });
  return { cards: result, added, updated };
};

export const removeFlashcard = (cards, id) =>
  (Array.isArray(cards) ? cards : []).filter(card => card.id !== String(id));

/**
 * 复习一张卡片（简化 SM-2）。
 * @param {Object} card
 * @param {number} quality 0~5（<3 视为忘记）
 * @param {{now?: number}} [options]
 */
export const reviewFlashcard = (card, quality, { now = Date.now() } = {}) => {
  if (!card || typeof card !== 'object') {
    throw new Error('卡片不存在');
  }
  const score = clamp(Math.round(Number(quality) || 0), 0, 5);
  let ease = clamp(Number(card.ease) || DEFAULT_EASE, MIN_EASE, MAX_EASE);
  let repetitions = Math.max(0, Number(card.repetitions) || 0);
  let intervalDays = Math.max(0, Number(card.intervalDays) || 0);
  let lapses = Math.max(0, Number(card.lapses) || 0);
  let dueAt;

  if (score < 3) {
    lapses += 1;
    repetitions = 0;
    intervalDays = 0;
    dueAt = now + RELEARN_DELAY_MS;
  } else {
    if (repetitions === 0) {
      intervalDays = 1;
    } else if (repetitions === 1) {
      intervalDays = 6;
    } else {
      intervalDays = Math.max(1, Math.round(intervalDays * ease));
    }
    repetitions += 1;
    const delta = 0.1 - (5 - score) * (0.08 + (5 - score) * 0.02);
    ease = clamp(ease + delta, MIN_EASE, MAX_EASE);
    dueAt = now + intervalDays * DAY_MS;
  }

  return {
    ...card,
    ease: Number(ease.toFixed(4)),
    intervalDays,
    repetitions,
    lapses,
    dueAt,
    lastReviewedAt: now,
    updatedAt: now,
  };
};

/** 到期卡片（dueAt <= now），按到期时间升序、创建时间升序。 */
export const getDueFlashcards = (cards, now = Date.now()) =>
  (Array.isArray(cards) ? cards : [])
    .filter(card => card && Number(card.dueAt) <= now)
    .sort((a, b) => Number(a.dueAt) - Number(b.dueAt) || Number(a.createdAt) - Number(b.createdAt));

export const getFlashcardStats = (cards, now = Date.now()) => {
  const list = Array.isArray(cards) ? cards : [];
  let due = 0;
  let fresh = 0;
  let learning = 0;
  list.forEach(card => {
    if (Number(card.dueAt) <= now) {
      due += 1;
    }
    if ((Number(card.repetitions) || 0) === 0) {
      fresh += 1;
    } else {
      learning += 1;
    }
  });
  return { total: list.length, due, fresh, learning };
};

export default {
  FLASHCARDS_STORAGE_KEY,
  DEFAULT_EASE,
  RELEARN_DELAY_MS,
  DAY_MS,
  REVIEW_QUALITY,
  makeFlashcardId,
  extractFlashcardsFromMarkdown,
  parseFlashcardsFromNote,
  createManualFlashcard,
  parseStoredFlashcards,
  loadFlashcards,
  saveFlashcards,
  upsertFlashcards,
  removeFlashcard,
  reviewFlashcard,
  getDueFlashcards,
  getFlashcardStats,
};
