/**
 * 协作光标/选区工具（NA-EXT-10）。
 *
 * 协作消息只传字符偏移与可选的 line/column；展示侧统一从当前正文重新
 * 派生行号列号，避免远端与服务端正文行数不一致时把光标标到错误位置。
 * 纯函数便于单测，不依赖 React Native。
 */

const PRESENCE_COLORS = [
  '#FF6B6B',
  '#4ECDC4',
  '#45B7D1',
  '#96CEB4',
  '#DDA0DD',
  '#F7DC6F',
  '#98D8C8',
  '#B39DDB',
];

/** 把字符偏移换算为 1 基行号/列号；越界偏移按 0..text.length 裁剪。 */
export const offsetToLineColumn = (text, offset) => {
  const source = typeof text === 'string' ? text : '';
  const numeric = Number(offset);
  const safe = Number.isFinite(numeric)
    ? Math.max(0, Math.min(Math.trunc(numeric), source.length))
    : 0;
  const before = source.slice(0, safe);
  const lines = before.split('\n');
  return {
    line: lines.length,
    column: lines[lines.length - 1].length + 1,
  };
};

/** 1 基行/列换算为字符偏移；越界行返回文末，越界列截到行尾。 */
export const lineColumnToOffset = (text, line, column) => {
  const source = typeof text === 'string' ? text : '';
  const targetLine = Math.max(1, Math.trunc(Number(line) || 1));
  const targetColumn = Math.max(1, Math.trunc(Number(column) || 1));
  let offset = 0;
  let currentLine = 1;
  while (currentLine < targetLine && offset < source.length) {
    const nextBreak = source.indexOf('\n', offset);
    if (nextBreak === -1) {
      return source.length;
    }
    offset = nextBreak + 1;
    currentLine += 1;
  }
  const lineBreak = source.indexOf('\n', offset);
  const lineEnd = lineBreak === -1 ? source.length : lineBreak;
  return Math.min(offset + targetColumn - 1, lineEnd);
};

/** 把 `#RGB`/`#RRGGBB` 转成带透明度的 rgba；非法值回退到默认协作色。 */
export const hexToRgba = (color, alpha = 1) => {
  const raw = String(color || '').trim();
  const match = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(raw);
  if (!match) {
    return `rgba(255, 107, 107, ${alpha})`;
  }
  let hex = match[1];
  if (hex.length === 3) {
    hex = hex
      .split('')
      .map(char => char + char)
      .join('');
  }
  const red = parseInt(hex.slice(0, 2), 16);
  const green = parseInt(hex.slice(2, 4), 16);
  const blue = parseInt(hex.slice(4, 6), 16);
  return `rgba(${red}, ${green}, ${blue}, ${alpha})`;
};

/**
 * 计算正文内需要绘制的远端光标/选区。
 *
 * 光标优先使用字符偏移 `cursor.position`；只有行列时由当前正文派生。
 * 零长度光标扩展为「覆盖一个字符」的高亮块（空正文不画），这样在
 * 纯文本 TextInput 上也能看到一个可见的远端位置。选区按 start/end 裁剪。
 */
export const buildRemoteHighlights = ({
  collaborators = {},
  cursors = {},
  selections = {},
  content = '',
  selfName = null,
} = {}) => {
  const source = typeof content === 'string' ? content : '';
  if (!source) {
    return [];
  }
  const highlights = [];
  Object.entries(collaborators || {}).forEach(([userId, info]) => {
    if (!info) {
      return;
    }
    if (
      selfName &&
      String(info.username || '').toLowerCase() ===
        String(selfName).toLowerCase()
    ) {
      return;
    }
    const color = resolveColor(userId, info.color);
    const selection = normalizeSelection(selections?.[userId]);
    if (selection && selection.end > selection.start) {
      const start = Math.max(0, Math.min(selection.start, source.length - 1));
      const end = Math.max(start + 1, Math.min(selection.end, source.length));
      highlights.push({ userId, color, start, end, kind: 'selection' });
      return;
    }

    const cursor = cursors?.[userId];
    let offset = Number(cursor?.position);
    if (!Number.isFinite(offset)) {
      if (Number.isFinite(Number(cursor?.line))) {
        offset = lineColumnToOffset(
          source,
          cursor.line,
          cursor.column,
        );
      } else {
        return;
      }
    }
    const start = Math.max(0, Math.min(Math.trunc(offset), source.length - 1));
    highlights.push({
      userId,
      color,
      start,
      end: start + 1,
      kind: 'cursor',
    });
  });
  return highlights.sort((left, right) => left.start - right.start);
};

/**
 * 把正文按远端高亮切成可渲染片段；重叠时先到者优先，未覆盖部分原样返回。
 */
export const buildCursorSegments = (content, highlights = []) => {
  const source = typeof content === 'string' ? content : '';
  const sorted = (Array.isArray(highlights) ? highlights : [])
    .filter(item => item && item.start < item.end)
    .sort((left, right) => left.start - right.start);
  const segments = [];
  let cursor = 0;
  sorted.forEach(highlight => {
    const start = Math.max(cursor, Math.min(highlight.start, source.length));
    const end = Math.max(start, Math.min(highlight.end, source.length));
    if (start > cursor) {
      segments.push({ text: source.slice(cursor, start), highlighted: false });
    }
    if (end > start) {
      segments.push({
        text: source.slice(start, end),
        highlighted: true,
        color: highlight.color,
        kind: highlight.kind,
        userId: highlight.userId,
      });
      cursor = end;
    }
  });
  if (cursor < source.length) {
    segments.push({ text: source.slice(cursor), highlighted: false });
  }
  return segments;
};

const hashColor = userId => {
  const value = String(userId || '');
  let hash = 0;
  for (let index = 0; index < value.length; index += 1) {
    hash = (hash * 31 + value.charCodeAt(index)) % 100000;
  }
  return PRESENCE_COLORS[hash % PRESENCE_COLORS.length];
};

const resolveColor = (userId, provided) => {
  if (typeof provided === 'string' && provided.trim()) {
    return provided;
  }
  return hashColor(userId);
};

const normalizeSelection = selection => {
  if (!selection) {
    return null;
  }
  const start = Number(selection.start);
  const end = Number(selection.end);
  if (!Number.isFinite(start) || !Number.isFinite(end)) {
    return null;
  }
  return {
    start: Math.max(0, Math.trunc(start)),
    end: Math.max(0, Math.trunc(end)),
  };
};

/**
 * 计算远端协作者的展示摘要。
 *
 * - 选区优先：有非空选区时显示选中字数；
 * - 否则显示远端上报的行/列；若只有选区偏移，则从正文重新派生；
 * - 什么都没收到时显示「正在查看」。
 */
export const buildRemotePresence = ({
  collaborators = {},
  cursors = {},
  selections = {},
  content = '',
  selfName = null,
} = {}) => {
  const entries = [];
  Object.entries(collaborators || {}).forEach(([userId, info]) => {
    if (!info) {
      return;
    }
    if (
      selfName &&
      String(info.username || '').toLowerCase() ===
        String(selfName).toLowerCase()
    ) {
      return;
    }

    const cursor = cursors?.[userId] || null;
    const selection = normalizeSelection(selections?.[userId]);
    const selectionLength =
      selection && selection.end > selection.start
        ? selection.end - selection.start
        : 0;
    const derived = selection
      ? offsetToLineColumn(content, selection.end)
      : null;
    const line =
      derived?.line ||
      (Number.isFinite(Number(cursor?.line)) ? Number(cursor.line) : null);
    const column =
      derived?.column ||
      (Number.isFinite(Number(cursor?.column)) ? Number(cursor.column) : 1);

    let label = '正在查看';
    if (selectionLength > 0 && line) {
      label = `第 ${line} 行 · 选中 ${selectionLength} 字`;
    } else if (line) {
      label = `第 ${line} 行 · 第 ${column} 列`;
    }

    entries.push({
      userId,
      username: info.username || '协作者',
      color: resolveColor(userId, info.color),
      cursor,
      selection,
      selectionLength,
      line,
      column,
      label,
    });
  });

  return entries.sort((left, right) =>
    String(left.username).localeCompare(String(right.username)),
  );
};

export default {
  offsetToLineColumn,
  lineColumnToOffset,
  buildRemotePresence,
  buildRemoteHighlights,
  buildCursorSegments,
  hexToRgba,
};
