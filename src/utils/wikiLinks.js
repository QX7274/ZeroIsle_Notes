/**
 * Wiki 双链解析（Obsidian 风格）。
 *
 * 支持语法：
 * - [[笔记标题]]
 * - [[笔记标题|显示别名]]
 * - [[笔记标题#小节]]
 * - [[笔记标题#小节|显示别名]]
 * - [[#当前笔记小节]]（仅锚点，不产生跨笔记链接）
 *
 * 约定：
 * - 双链不跨行，内部不能包含 `[` / `]`；
 * - 默认忽略围栏代码块（``` / ~~~）与行内代码（`...`）中的伪链接；
 * - 匹配标题时忽略大小写、首尾空白与连续空白差异；
 * - 这里的函数全部是纯函数，不依赖 Realm / React Native，方便单测与基准复用。
 */

const WIKI_SCAN_PREFIX = '[[';
const WIKI_SCAN_SUFFIX = ']]';
const DEFAULT_CONTEXT_RADIUS = 30;

const normalizeText = value => {
  const text = value === null || value === undefined ? '' : String(value);
  return typeof text.normalize === 'function' ? text.normalize('NFKC') : text;
};

/** 标题归一化：用于比较双链目标与笔记标题（大小写/空白不敏感）。 */
export const normalizeWikiTitle = value =>
  normalizeText(value).trim().replace(/\s+/g, ' ').toLowerCase();

/** 解析双链内部文本（不含两侧方括号）。非法时返回 null。 */
export const parseWikiLinkInner = inner => {
  const text = String(inner === null || inner === undefined ? '' : inner);
  if (!text || /[\r\n[\]]/.test(text)) {
    return null;
  }

  const pipeIndex = text.indexOf('|');
  const leftRaw = pipeIndex >= 0 ? text.slice(0, pipeIndex) : text;
  const aliasRaw = pipeIndex >= 0 ? text.slice(pipeIndex + 1) : '';
  const left = leftRaw.trim();
  if (!left) {
    return null;
  }

  const hashIndex = left.indexOf('#');
  const targetRaw = hashIndex >= 0 ? left.slice(0, hashIndex) : left;
  const headingRaw = hashIndex >= 0 ? left.slice(hashIndex + 1) : '';
  const target = targetRaw.trim().replace(/\s+/g, ' ');
  const heading = headingRaw.trim().replace(/\s+/g, ' ');
  const alias = aliasRaw.trim().replace(/\s+/g, ' ');

  if (!target && !heading) {
    return null;
  }

  const display = alias || target || heading;
  return {
    raw: `[[${text}]]`,
    target,
    heading,
    alias,
    display,
    normalizedTarget: normalizeWikiTitle(target),
    isSelfAnchor: !target,
  };
};

/**
 * 找出文本中所有代码范围（围栏代码块 + 行内代码），用于跳过伪双链。
 * 逐行扫描，避免复杂正则在长文档上回溯。
 */
const collectCodeRanges = source => {
  const ranges = [];
  const lines = source.split('\n');
  let offset = 0;
  let fence = null;
  let fenceStart = 0;

  const pushInlineCodeRanges = (lineText, lineStart) => {
    let i = 0;
    while (i < lineText.length) {
      if (lineText[i] !== '`') {
        i += 1;
        continue;
      }
      let runEnd = i;
      while (runEnd < lineText.length && lineText[runEnd] === '`') {
        runEnd += 1;
      }
      const runLength = runEnd - i;
      // 在同一行里寻找等长的闭合反引号串。
      let close = runEnd;
      let found = -1;
      while (close < lineText.length) {
        if (lineText[close] !== '`') {
          close += 1;
          continue;
        }
        let closeEnd = close;
        while (closeEnd < lineText.length && lineText[closeEnd] === '`') {
          closeEnd += 1;
        }
        if (closeEnd - close === runLength) {
          found = closeEnd;
          break;
        }
        close = closeEnd;
      }
      if (found === -1) {
        i = runEnd;
        continue;
      }
      ranges.push([lineStart + i, lineStart + found]);
      i = found;
    }
  };

  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index];
    const fenceMatch = /^ {0,3}(`{3,}|~{3,})/.exec(line);
    if (fence) {
      if (fenceMatch && fenceMatch[1][0] === fence[0] && fenceMatch[1].length >= fence.length) {
        const lineEnd = offset + line.length;
        ranges.push([fenceStart, lineEnd]);
        fence = null;
      }
    } else if (fenceMatch) {
      fence = fenceMatch[1];
      fenceStart = offset;
    } else {
      pushInlineCodeRanges(line, offset);
    }
    offset += line.length + 1;
  }

  if (fence) {
    ranges.push([fenceStart, source.length]);
  }

  return ranges;
};

const isInsideRanges = (ranges, position, cursor) => {
  let nextCursor = cursor;
  while (nextCursor < ranges.length && ranges[nextCursor][1] < position) {
    nextCursor += 1;
  }
  const range = ranges[nextCursor];
  return {
    inside: Boolean(range && range[0] <= position && position < range[1]),
    cursor: nextCursor,
  };
};

/** 构建双链上下文片段（折叠空白，前后各取 radius 个字符）。 */
export const buildWikiLinkContext = (source, start, end, radius = DEFAULT_CONTEXT_RADIUS) => {
  const from = Math.max(0, start - radius);
  const to = Math.min(source.length, end + radius);
  const slice = source.slice(from, to).replace(/\s+/g, ' ').trim();
  return `${from > 0 ? '…' : ''}${slice}${to < source.length ? '…' : ''}`;
};

/**
 * 提取全部双链出现位置。
 * @param {string} content
 * @param {{includeCode?: boolean, contextRadius?: number}} [options]
 * @returns {Array<Object>}
 */
export const extractWikiLinkOccurrences = (content, options = {}) => {
  const source = content === null || content === undefined ? '' : String(content);
  if (!source.includes(WIKI_SCAN_PREFIX)) {
    return [];
  }
  const { includeCode = false, contextRadius = DEFAULT_CONTEXT_RADIUS } = options;
  const ranges = includeCode ? [] : collectCodeRanges(source);
  const occurrences = [];
  let rangeCursor = 0;
  let cursor = 0;

  while (cursor < source.length) {
    const start = source.indexOf(WIKI_SCAN_PREFIX, cursor);
    if (start === -1) {
      break;
    }
    const end = source.indexOf(WIKI_SCAN_SUFFIX, start + WIKI_SCAN_PREFIX.length);
    if (end === -1) {
      break;
    }
    const innerStart = start + WIKI_SCAN_PREFIX.length;
    const innerEnd = end;
    const inner = source.slice(innerStart, innerEnd);
    if (/[\r\n[\]]/.test(inner)) {
      // 非法内部文本：从下一个字符继续找，避免吞掉后面的合法链接。
      cursor = start + 1;
      continue;
    }

    let inCode = false;
    if (!includeCode && ranges.length > 0) {
      const check = isInsideRanges(ranges, start, rangeCursor);
      rangeCursor = check.cursor;
      inCode = check.inside;
      if (!inCode) {
        const endCheck = isInsideRanges(ranges, end, rangeCursor);
        rangeCursor = endCheck.cursor;
        inCode = endCheck.inside;
      }
    }

    if (!inCode) {
      const parsed = parseWikiLinkInner(inner);
      if (parsed) {
        occurrences.push({
          ...parsed,
          start,
          end: end + WIKI_SCAN_SUFFIX.length,
          innerStart,
          innerEnd,
          context: buildWikiLinkContext(
            source,
            start,
            end + WIKI_SCAN_SUFFIX.length,
            contextRadius,
          ),
        });
      }
    }
    cursor = end + WIKI_SCAN_SUFFIX.length;
  }

  return occurrences;
};

/** 提取去重后的跨笔记双链目标，保留首次出现时的标题写法与锚点。 */
export const extractWikiTargets = (content, options = {}) => {
  const seen = new Set();
  const targets = [];
  extractWikiLinkOccurrences(content, options).forEach(occurrence => {
    if (occurrence.isSelfAnchor || seen.has(occurrence.normalizedTarget)) {
      return;
    }
    seen.add(occurrence.normalizedTarget);
    targets.push({
      target: occurrence.target,
      normalizedTarget: occurrence.normalizedTarget,
      heading: occurrence.heading,
      headings: occurrence.heading ? [occurrence.heading] : [],
      alias: occurrence.alias,
      display: occurrence.display,
    });
  });
  return targets;
};

/** 提取去重后的双链目标标题（不含别名/锚点）。 */
export const extractWikiLinkTitles = (content, options = {}) =>
  extractWikiTargets(content, options).map(item => item.target);

/** 判断一条笔记正文是否链接到指定标题（支持别名与锚点）。 */
export const noteLinksTo = (content, targetTitle, options = {}) => {
  const normalized = normalizeWikiTitle(targetTitle);
  if (!normalized) {
    return false;
  }
  return extractWikiLinkOccurrences(content, options).some(
    occurrence => !occurrence.isSelfAnchor && occurrence.normalizedTarget === normalized,
  );
};

/**
 * 从一组来源笔记中找出链接到目标标题的反链（每个来源笔记一条，附带全部命中上下文）。
 * @param {Array<Object>} notes
 * @param {string} targetTitle
 * @param {{excludeId?: string, includeCode?: boolean, contextRadius?: number}} [options]
 */
export const findIncomingWikiLinks = (notes, targetTitle, options = {}) => {
  const normalized = normalizeWikiTitle(targetTitle);
  if (!normalized) {
    return [];
  }
  const { excludeId, ...parseOptions } = options;
  const excluded = excludeId === null || excludeId === undefined ? '' : String(excludeId);
  const found = [];

  (Array.isArray(notes) ? notes : []).forEach(note => {
    if (!note || note.is_deleted === true) {
      return;
    }
    const noteId = note._id !== undefined && note._id !== null ? note._id : note.id;
    if (excluded && String(noteId) === excluded) {
      return;
    }
    const matches = extractWikiLinkOccurrences(note.content, parseOptions).filter(
      occurrence => !occurrence.isSelfAnchor && occurrence.normalizedTarget === normalized,
    );
    if (matches.length > 0) {
      found.push({
        note,
        noteId: String(noteId === undefined || noteId === null ? '' : noteId),
        occurrences: matches,
        context: matches[0].context,
      });
    }
  });

  return found;
};

/**
 * 解析正文中的出链，并映射到给定笔记集合。
 * @param {string} content
 * @param {Array<Object>} notes
 * @param {{includeCode?: boolean}} [options]
 * @returns {{links: Array<Object>, unresolved: Array<Object>}}
 */
export const resolveWikiLinks = (content, notes, options = {}) => {
  const titleMap = new Map();
  (Array.isArray(notes) ? notes : []).forEach(note => {
    if (!note || note.is_deleted === true) {
      return;
    }
    const key = normalizeWikiTitle(note.title);
    if (!key) {
      return;
    }
    if (!titleMap.has(key)) {
      titleMap.set(key, note);
    }
  });

  const links = [];
  const unresolved = [];
  extractWikiTargets(content, options).forEach(item => {
    const note = titleMap.get(item.normalizedTarget) || null;
    const entry = { ...item, note };
    links.push(entry);
    if (!note) {
      unresolved.push(entry);
    }
  });

  return { links, unresolved };
};

const resolveNoteId = note => {
  if (!note) {
    return '';
  }
  const raw = note._id !== undefined && note._id !== null ? note._id : note.id;
  return raw === undefined || raw === null ? '' : String(raw);
};

/** 标题是否可作为合法双链目标（不能包含跨行/括号/别名分隔符）。 */
const isWrappableTitle = title => !/[\[\]|\r\n]/.test(title);

/**
 * 在单篇正文中寻找指向 targetTitle 的「未链接提及」：
 * - 忽略围栏/行内代码与已有 [[双链]] 内的文本；
 * - 忽略大小写；返回带上下文的命中位置。
 */
export const findUnlinkedOccurrencesInContent = (content, targetTitle, options = {}) => {
  const source = content === null || content === undefined ? '' : String(content);
  const needle = String(targetTitle === null || targetTitle === undefined ? '' : targetTitle).trim();
  if (!source || !needle) {
    return [];
  }
  const { contextRadius = DEFAULT_CONTEXT_RADIUS } = options;
  const codeRanges = collectCodeRanges(source);
  const wikiRanges = extractWikiLinkOccurrences(source, {
    includeCode: true,
    contextRadius,
  }).map(occurrence => [occurrence.start, occurrence.end]);
  const excluded = [...codeRanges, ...wikiRanges].sort((a, b) => a[0] - b[0]);
  const lowerSource = source.toLowerCase();
  const lowerNeedle = needle.toLowerCase();
  const occurrences = [];
  let from = 0;

  while (from <= lowerSource.length) {
    const index = lowerSource.indexOf(lowerNeedle, from);
    if (index === -1) {
      break;
    }
    const end = index + lowerNeedle.length;
    const blocked = excluded.some(([start, finish]) => index < finish && end > start);
    if (!blocked) {
      occurrences.push({
        index,
        end,
        text: source.slice(index, end),
        context: buildWikiLinkContext(source, index, end, contextRadius),
      });
    }
    from = index + Math.max(1, lowerNeedle.length);
  }

  return occurrences;
};

/**
 * 从一组笔记中找出包含目标标题纯文本、但尚未形成 [[双链]] 的提及。
 * @param {Array<Object>} notes
 * @param {string} targetTitle
 * @param {{excludeId?: string, contextRadius?: number}} [options]
 */
export const findUnlinkedMentions = (notes, targetTitle, options = {}) => {
  const excludedId = options.excludeId === undefined || options.excludeId === null
    ? ''
    : String(options.excludeId);
  const found = [];
  (Array.isArray(notes) ? notes : []).forEach(note => {
    if (!note || note.is_deleted === true) {
      return;
    }
    const noteId = resolveNoteId(note);
    if (excludedId && noteId === excludedId) {
      return;
    }
    const occurrences = findUnlinkedOccurrencesInContent(note.content, targetTitle, options);
    if (occurrences.length > 0) {
      found.push({
        note,
        noteId,
        occurrences,
        context: occurrences[0].context,
      });
    }
  });
  return found;
};

/**
 * 把正文中第一处未链接提及替换为 [[提及文本]]。
 * @returns {{content: string, changed: boolean, index: number}}
 */
export const wrapFirstUnlinkedMention = (content, targetTitle) => {
  const source = content === null || content === undefined ? '' : String(content);
  const needle = String(targetTitle === null || targetTitle === undefined ? '' : targetTitle).trim();
  if (!isWrappableTitle(needle)) {
    return { content: source, changed: false, index: -1 };
  }
  const occurrences = findUnlinkedOccurrencesInContent(source, needle);
  if (occurrences.length === 0) {
    return { content: source, changed: false, index: -1 };
  }
  const first = occurrences[0];
  const wrapped = `[[${source.slice(first.index, first.end)}]]`;
  return {
    content: `${source.slice(0, first.index)}${wrapped}${source.slice(first.end)}`,
    changed: true,
    index: first.index,
  };
};

/**
 * 构建本地双向链接图谱（纯函数，不做 I/O）：
 * - nodes：每篇未删除笔记的入链/出链/未解析数量与孤立标记；
 * - edges：已解析的引用边（按目标去重）；
 * - unresolved：未创建目标的聚合列表（计数与来源笔记）。
 */
export const buildWikiLinkGraph = (notes, options = {}) => {
  const list = Array.isArray(notes) ? notes : [];
  const titleMap = new Map();
  const nodeMap = new Map();

  list.forEach(note => {
    if (!note || note.is_deleted === true) {
      return;
    }
    const id = resolveNoteId(note);
    if (!id) {
      return;
    }
    const title = String(note.title || '').trim() || '未命名';
    const normalized = normalizeWikiTitle(title);
    if (normalized && !titleMap.has(normalized)) {
      titleMap.set(normalized, id);
    }
    if (!nodeMap.has(id)) {
      nodeMap.set(id, {
        id,
        title,
        incoming: 0,
        outgoing: 0,
        unresolved: 0,
      });
    }
  });

  const edges = [];
  const unresolvedMap = new Map();

  list.forEach(note => {
    if (!note || note.is_deleted === true) {
      return;
    }
    const fromId = resolveNoteId(note);
    const fromNode = fromId ? nodeMap.get(fromId) : null;
    if (!fromNode) {
      return;
    }
    extractWikiTargets(note.content, options).forEach(target => {
      const targetId = titleMap.get(target.normalizedTarget);
      if (targetId && targetId !== fromId) {
        fromNode.outgoing += 1;
        const targetNode = nodeMap.get(targetId);
        if (targetNode) {
          targetNode.incoming += 1;
        }
        edges.push({
          from: fromId,
          fromTitle: fromNode.title,
          to: targetId,
          toTitle: targetNode ? targetNode.title : target.target,
          heading: target.heading || '',
        });
        return;
      }
      if (targetId === fromId) {
        return;
      }
      fromNode.unresolved += 1;
      const key = target.normalizedTarget;
      if (!key) {
        return;
      }
      let entry = unresolvedMap.get(key);
      if (!entry) {
        entry = {
          target: target.target,
          normalizedTarget: key,
          count: 0,
          sources: [],
        };
        unresolvedMap.set(key, entry);
      }
      entry.count += 1;
      if (!entry.sources.some(source => source.id === fromId)) {
        entry.sources.push({ id: fromId, title: fromNode.title });
      }
    });
  });

  const nodes = Array.from(nodeMap.values()).map(node => ({
    ...node,
    isOrphan: node.incoming === 0 && node.outgoing === 0 && node.unresolved === 0,
  }));
  const unresolved = Array.from(unresolvedMap.values()).sort((a, b) => b.count - a.count);

  return {
    nodes,
    edges,
    unresolved,
    stats: {
      notes: nodes.length,
      resolvedEdges: edges.length,
      unresolvedLinks: nodes.reduce((sum, node) => sum + node.unresolved, 0),
      unresolvedTargets: unresolved.length,
      orphans: nodes.filter(node => node.isOrphan).length,
    },
  };
};

/**
 * 找到 Markdown 标题（`#` 1~6 级，跳过代码围栏）在正文中的起始偏移。
 * 用于双链 `[[笔记#小节]]` 打开后把编辑器光标定位到标题行。
 * @returns {number} 字符偏移；未找到返回 -1
 */
export const findHeadingOffset = (content, heading) => {
  const source = content === null || content === undefined ? '' : String(content);
  const target = normalizeWikiTitle(heading);
  if (!source || !target) {
    return -1;
  }
  const lines = source.split('\n');
  let offset = 0;
  let fence = null;

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    const fenceMatch = /^ {0,3}(`{3,}|~{3,})/.exec(line);
    if (fence) {
      if (
        fenceMatch &&
        fenceMatch[1][0] === fence[0] &&
        fenceMatch[1].length >= fence.length
      ) {
        fence = null;
      }
      offset += line.length + 1;
      continue;
    }
    if (fenceMatch) {
      fence = fenceMatch[1];
      offset += line.length + 1;
      continue;
    }
    const headingMatch = /^ {0,3}(#{1,6})\s+(.*?)\s*#*\s*$/.exec(line);
    if (headingMatch && normalizeWikiTitle(headingMatch[2]) === target) {
      return offset;
    }
    offset += line.length + 1;
  }

  return -1;
};

export default {
  normalizeWikiTitle,
  parseWikiLinkInner,
  extractWikiLinkOccurrences,
  extractWikiTargets,
  extractWikiLinkTitles,
  noteLinksTo,
  findIncomingWikiLinks,
  resolveWikiLinks,
  buildWikiLinkContext,
  findUnlinkedOccurrencesInContent,
  findUnlinkedMentions,
  wrapFirstUnlinkedMention,
  buildWikiLinkGraph,
  findHeadingOffset,
};
