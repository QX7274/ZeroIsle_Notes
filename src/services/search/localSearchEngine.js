/**
 * 本地搜索倒排索引引擎（纯 JS，不依赖 React Native / Realm）。
 *
 * 旧实现每次查询都对全部数据做 `toLowerCase + includes + 逐字符子序列` 全量扫描，
 * 复杂度 O(N × 文本长度)。本引擎维护增量倒排索引：
 * - 对 CJK / 字母数字连续段生成「相邻二元组」posting（b:xy）；
 * - 对单字符查询生成字符 posting（c:x）；
 * - 查询先对各 term 的 posting 取交集，再只在候选上做最终验证与打分；
 * - 精确候选为空时回退旧版子序列模糊匹配，以保留容错能力。
 *
 * 结果形状与旧 `searchSlice.performLocalSearch` 保持一致：
 * `{...item, relevanceScore, matchDetails, searchQuery, type, displayTitle, displayContent}`。
 */
import {
  extractWikiLinkTitles,
  noteLinksTo,
  normalizeWikiTitle,
} from '../../utils/wikiLinks';

const DEFAULT_CONTEXT_RADIUS = 30;
const DEFAULT_MAX_CONTENT_MATCHES = 50;

const CJK_RANGES = [
  [0x3400, 0x4dbf],
  [0x4e00, 0x9fff],
  [0xf900, 0xfaff],
];

const isCjkCode = code =>
  CJK_RANGES.some(([start, end]) => code >= start && code <= end);

const isAlnumCode = code =>
  (code >= 0x30 && code <= 0x39) || // 0-9
  (code >= 0x61 && code <= 0x7a) || // a-z
  (code >= 0x41 && code <= 0x5a) || // A-Z
  code === 0x5f; // _

const isSearchableCode = code => isCjkCode(code) || isAlnumCode(code);

/** 文本归一化（全半角统一 + 小写），与旧实现同样是查询与索引入口。 */
export const normalizeSearchText = value => {
  const text = value === null || value === undefined ? '' : String(value);
  const normalized = typeof text.normalize === 'function' ? text.normalize('NFKC') : text;
  return normalized.toLowerCase();
};

const normalizeTags = tags => {
  if (Array.isArray(tags)) {
    return tags.map(String);
  }
  if (tags && typeof tags.length === 'number') {
    try {
      return Array.from(tags).map(String);
    } catch (_) {
      return [];
    }
  }
  return [];
};

const getItemFields = item => {
  const title = item.title || item.name || item.fileName || '';
  const content = item.content || item.description || item.text || '';
  const tags = normalizeTags(item.tags);
  const path = item.path || item.uri || item.filePath || '';
  // searchText：由持久化搜索索引传入的派生全文（PDF 文本/OCR/批注/附件名），
  // 只参与匹配与摘要，不替换展示用的原始 content。
  const searchText = typeof item.searchText === 'string' ? item.searchText : '';
  return { title, content, tags, path, searchText };
};

/** 与 searchSlice 旧实现一致的类型推断。 */
export const detectItemType = item => {
  if (!item) {
    return 'unknown';
  }
  if (item.type) {
    return item.type;
  }
  if (item.sourceType) {
    return item.sourceType;
  }
  if (item.noteType) {
    return item.noteType;
  }

  const fileName = item.fileName || item.name || item.title || '';
  const path = item.path || item.uri || item.filePath || '';
  const fullName = fileName || path;

  if (fullName) {
    const extension = fullName.toLowerCase().split('.').pop();
    switch (extension) {
      case 'pdf':
        return 'pdf';
      case 'ppt':
      case 'pptx':
        return 'ppt';
      case 'doc':
      case 'docx':
        return 'doc';
      case 'md':
      case 'markdown':
        return 'md';
      case 'txt':
        return 'text';
      case 'jpg':
      case 'jpeg':
      case 'png':
      case 'gif':
      case 'bmp':
        return 'image';
      case 'mp3':
      case 'wav':
      case 'aac':
        return 'audio';
      case 'mp4':
      case 'avi':
      case 'mov':
        return 'video';
      default:
        break;
    }
  }

  if (item.sourceType === 'reminder' || item.dueDate || item.reminder) {
    return 'reminder';
  }
  if (item.content || item.title) {
    return 'note';
  }
  return 'unknown';
};

/** 旧版标题/标签/路径使用的子序列模糊匹配。 */
export const fuzzySubsequenceMatch = (text, query) => {
  if (!text || !query) {
    return false;
  }
  const textLower = String(text).toLowerCase();
  const queryLower = String(query).toLowerCase();
  if (textLower.includes(queryLower)) {
    return true;
  }
  let queryIndex = 0;
  for (let i = 0; i < textLower.length && queryIndex < queryLower.length; i += 1) {
    if (textLower[i] === queryLower[queryIndex]) {
      queryIndex += 1;
    }
  }
  return queryIndex === queryLower.length;
};

/**
 * 为已归一化文本生成索引 token 并回调。
 *
 * 规则：连续的 CJK / 字母数字字符视为一个 run；
 * - run 中每个不同字符生成 `c:<char>`（单字符查询与模糊回退候选）；
 * - run 中每个相邻字符对生成 `b:<c1><c2>`（>=2 字符查询候选）。
 */
const forEachIndexToken = (normalizedText, callback) => {
  if (!normalizedText) {
    return;
  }
  let run = '';
  const flushRun = () => {
    if (!run) {
      return;
    }
    const seen = new Set();
    let previous = '';
    for (let i = 0; i < run.length; i += 1) {
      const ch = run[i];
      const charToken = `c:${ch}`;
      if (!seen.has(charToken)) {
        seen.add(charToken);
        callback(charToken);
      }
      if (previous) {
        callback(`b:${previous}${ch}`);
      }
      previous = ch;
    }
    run = '';
  };

  for (let i = 0; i < normalizedText.length; i += 1) {
    const code = normalizedText.charCodeAt(i);
    if (isSearchableCode(code)) {
      run += normalizedText[i];
    } else if (run) {
      flushRun();
    }
  }
  flushRun();
};

/** 生成查询 term 的 token 列表（去重）。 */
export const tokenizeQueryTerm = term => {
  const normalized = normalizeSearchText(term);
  if (!normalized) {
    return [];
  }
  const tokens = [];
  const seen = new Set();
  let run = '';
  const flushRun = () => {
    if (!run) {
      return;
    }
    if (run.length === 1) {
      const token = `c:${run}`;
      if (!seen.has(token)) {
        seen.add(token);
        tokens.push(token);
      }
    } else {
      for (let i = 0; i < run.length - 1; i += 1) {
        const token = `b:${run[i]}${run[i + 1]}`;
        if (!seen.has(token)) {
          seen.add(token);
          tokens.push(token);
        }
      }
    }
    run = '';
  };
  for (let i = 0; i < normalized.length; i += 1) {
    const code = normalized.charCodeAt(i);
    if (isSearchableCode(code)) {
      run += normalized[i];
    } else if (run) {
      flushRun();
    }
  }
  flushRun();
  return tokens;
};

const MAX_STORED_CONTEXT_MATCHES = 3;

/**
 * 统计并采样正文命中：
 * - 计数最多 maxCount 次（用于相关性打分，避免热门词在超长正文上无界扫描）；
 * - 仅前 MAX_STORED_CONTEXT_MATCHES 次生成上下文字符串（UI 摘要只消费第一条），
 *   避免为每条候选分配几十个上下文对象。
 */
const scanContentMatches = (
  content,
  contentLower,
  term,
  highlight,
  maxCount = DEFAULT_MAX_CONTENT_MATCHES,
) => {
  const matches = [];
  let count = 0;
  if (!content || !contentLower || !term) {
    return { matches, count };
  }
  let index = contentLower.indexOf(term);
  while (index !== -1 && count < maxCount) {
    if (count < MAX_STORED_CONTEXT_MATCHES) {
      const start = Math.max(0, index - DEFAULT_CONTEXT_RADIUS);
      const end = Math.min(content.length, index + term.length + DEFAULT_CONTEXT_RADIUS);
      matches.push({
        index,
        context: content.substring(start, end),
        highlight,
      });
    }
    count += 1;
    index = contentLower.indexOf(term, index + term.length);
  }
  return { matches, count };
};

const resolveItemId = item => {
  const id = item._id !== undefined && item._id !== null
    ? item._id
    : item.id !== undefined && item.id !== null
      ? item.id
      : null;
  return id === null || id === '' ? null : String(id);
};

const buildItemKey = (item, index) => {
  const id = resolveItemId(item);
  if (id !== null) {
    return `${item.sourceType || item.type || 'item'}:${id}`;
  }
  return `__anon__:${index}`;
};

const buildFingerprint = item => {
  const { title, content, tags, path, searchText } = getItemFields(item);
  const updated = item.updated_at || item.updatedAt || item.timestamp || '';
  const updatedKey =
    updated instanceof Date
      ? updated.getTime()
      : typeof updated === 'number'
        ? updated
        : String(updated);
  return [
    item.sourceType || item.type || '',
    title.length,
    content.length,
    tags.length,
    path.length,
    searchText.length,
    updatedKey,
  ].join('|');
};

const matchesScope = (item, scope) => {
  if (!scope || scope === 'all') {
    return true;
  }
  return item.sourceType === scope || item.type === scope;
};

const matchesOperators = (item, operators) => {
  if (!operators) {
    return true;
  }
  if (operators.is && detectItemType(item) !== operators.is) {
    return false;
  }
  if (operators.tag) {
    const target = String(operators.tag).toLowerCase();
    const tags = normalizeTags(item.tags);
    if (!tags.some(tag => tag.toLowerCase() === target)) {
      return false;
    }
  }
  if (operators.linkedTo) {
    const content = item.content || item.description || item.text || '';
    if (!noteLinksTo(content, operators.linkedTo)) {
      return false;
    }
  }
  return true;
};

/**
 * 本地搜索倒排索引。
 *
 * 典型用法：
 *   const engine = createLocalSearchEngine();
 *   engine.sync(items);              // 只重建变化条目
 *   const results = engine.search('关键词', { scope, operators });
 */
export class LocalSearchEngine {
  constructor(options = {}) {
    this.maxContentMatches = options.maxContentMatches || DEFAULT_MAX_CONTENT_MATCHES;
    this.entries = new Map(); // key -> entry
    this.bySlot = new Map(); // slot -> entry
    this.postings = new Map(); // token -> Set<slot>
    this.lastItems = null;
    this.generation = 0;
    this.nextSlot = 1;
    this.queryCount = 0;
  }

  get size() {
    return this.entries.size;
  }

  clear() {
    this.entries.clear();
    this.bySlot.clear();
    this.postings.clear();
    this.lastItems = null;
    this.generation = 0;
    this.nextSlot = 1;
  }

  _entryTokens(item) {
    const { title, content, tags, path, searchText } = getItemFields(item);
    const tokens = new Set();
    const add = text => {
      forEachIndexToken(normalizeSearchText(text), token => tokens.add(token));
    };
    add(title);
    add(content);
    add(searchText);
    tags.forEach(add);
    add(path);
    return tokens;
  }

  _addPostings(entry) {
    entry.tokens.forEach(token => {
      let posting = this.postings.get(token);
      if (!posting) {
        posting = new Set();
        this.postings.set(token, posting);
      }
      posting.add(entry.slot);
    });
  }

  _removePostings(entry) {
    entry.tokens.forEach(token => {
      const posting = this.postings.get(token);
      if (!posting) {
        return;
      }
      posting.delete(entry.slot);
      if (posting.size === 0) {
        this.postings.delete(token);
      }
    });
  }

  _replaceEntry(existing, item, key, fingerprint) {
    const tokens = this._entryTokens(item);
    if (existing) {
      this._removePostings(existing);
      existing.item = item;
      existing.key = key;
      existing.fingerprint = fingerprint;
      existing.tokens = tokens;
      existing.cached = null;
      existing.lastSeen = this.generation;
      this._addPostings(existing);
      return existing;
    }
    const entry = {
      key,
      slot: this.nextSlot,
      item,
      fingerprint,
      tokens,
      cached: null,
      lastSeen: this.generation,
    };
    this.nextSlot += 1;
    this._addPostings(entry);
    this.entries.set(key, entry);
    this.bySlot.set(entry.slot, entry);
    return entry;
  }

  _removeEntry(entry) {
    this._removePostings(entry);
    this.entries.delete(entry.key);
    this.bySlot.delete(entry.slot);
  }

  _hasUpdatedStamp(item) {
    const updated = item.updated_at || item.updatedAt || item.timestamp;
    return updated !== undefined && updated !== null && updated !== '';
  }

  _searchableFieldsEqual(a, b) {
    const fieldsA = getItemFields(a);
    const fieldsB = getItemFields(b);
    if (
      fieldsA.title !== fieldsB.title ||
      fieldsA.content !== fieldsB.content ||
      fieldsA.searchText !== fieldsB.searchText ||
      fieldsA.path !== fieldsB.path ||
      fieldsA.tags.length !== fieldsB.tags.length
    ) {
      return false;
    }
    for (let i = 0; i < fieldsA.tags.length; i += 1) {
      if (fieldsA.tags[i] !== fieldsB.tags[i]) {
        return false;
      }
    }
    return true;
  }

  /** 单条新增/更新（按 key 覆盖）。 */
  upsert(item) {
    if (!item) {
      return this;
    }
    this.generation += 1;
    const key = buildItemKey(item, this.entries.size);
    const existing = this.entries.get(key);
    if (existing && existing.item === item) {
      existing.lastSeen = this.generation;
      return this;
    }
    this._replaceEntry(existing, item, key, buildFingerprint(item));
    return this;
  }

  /** 按 key（sourceType:id 或 id）移除。 */
  remove(keyOrId) {
    const raw = String(keyOrId);
    if (this.entries.has(raw)) {
      this._removeEntry(this.entries.get(raw));
      return true;
    }
    let removed = false;
    const suffix = `:${raw}`;
    Array.from(this.entries.values()).forEach(entry => {
      if (entry.key.endsWith(suffix)) {
        this._removeEntry(entry);
        removed = true;
      }
    });
    return removed;
  }

  /**
   * 与数据源增量同步：
   * - 同引用或指纹未变化的条目不会重新分词；
   * - 本轮未出现的旧条目会被清理。
   */
  sync(items) {
    const list = Array.isArray(items) ? items : [];
    if (this.lastItems === list && list.length === this.entries.size) {
      return this;
    }
    this.generation += 1;
    const generation = this.generation;

    for (let index = 0; index < list.length; index += 1) {
      const item = list[index];
      if (!item) {
        continue;
      }
      const key = buildItemKey(item, index);
      const existing = this.entries.get(key);
      if (existing) {
        if (existing.item === item) {
          existing.lastSeen = generation;
          continue;
        }
        const fingerprint = buildFingerprint(item);
        if (
          existing.fingerprint === fingerprint &&
          (this._hasUpdatedStamp(item) || this._searchableFieldsEqual(existing.item, item))
        ) {
          existing.item = item;
          existing.cached = null;
          existing.lastSeen = generation;
          continue;
        }
        this._replaceEntry(existing, item, key, fingerprint);
        continue;
      }
      this._replaceEntry(null, item, key, buildFingerprint(item));
    }

    Array.from(this.entries.values()).forEach(entry => {
      if (entry.lastSeen !== generation) {
        this._removeEntry(entry);
      }
    });

    this.lastItems = list;
    return this;
  }

  _candidateSlots(terms) {
    const tokenSets = [];
    terms.forEach(term => {
      tokenizeQueryTerm(term).forEach(token => {
        tokenSets.push(this.postings.get(token) || null);
      });
    });

    if (tokenSets.some(set => set === null)) {
      return [];
    }
    if (tokenSets.length === 0) {
      // 纯符号查询没有倒排 token，退化为全量候选（极少数场景）。
      return Array.from(this.bySlot.keys());
    }
    tokenSets.sort((a, b) => a.size - b.size);
    const smallest = tokenSets[0];
    if (tokenSets.length === 1) {
      return Array.from(smallest);
    }
    const candidates = [];
    smallest.forEach(slot => {
      for (let i = 1; i < tokenSets.length; i += 1) {
        if (!tokenSets[i].has(slot)) {
          return;
        }
      }
      candidates.push(slot);
    });
    return candidates;
  }

  _scoreCandidateEntry(entry, cached, terms, originalQuery) {
    const item = entry.item;
    const { title } = cached.fields;
    const content = cached.searchableContent;
    const titleLower = cached.titleLower;
    const contentLower = cached.searchableContentLower;
    const tagsLower = cached.tagsLower;
    const pathLower = cached.pathLower;

    let relevanceScore = 0;
    const matchDetails = {
      titleMatch: false,
      contentMatch: false,
      matches: [],
      tagsMatch: false,
      pathMatch: false,
    };

    for (let i = 0; i < terms.length; i += 1) {
      const term = terms[i];
      let termScore = 0;

      if (titleLower && titleLower.includes(term)) {
        termScore += 10;
        matchDetails.titleMatch = true;
      }

      if (contentLower && contentLower.includes(term)) {
        const contentScan = scanContentMatches(
          content,
          contentLower,
          term,
          originalQuery,
          this.maxContentMatches,
        );
        if (contentScan.count > 0) {
          termScore += 5 + contentScan.count;
          matchDetails.contentMatch = true;
          matchDetails.matches.push(...contentScan.matches);
        }
      }

      if (tagsLower.length > 0) {
        tagsLower.forEach(tagLower => {
          if (tagLower.includes(term)) {
            termScore += 3;
            matchDetails.tagsMatch = true;
          }
        });
      }

      if (pathLower && pathLower.includes(term)) {
        termScore += 2;
        matchDetails.pathMatch = true;
      }

      if (termScore <= 0) {
        return null;
      }
      relevanceScore += termScore;
    }

    if (relevanceScore <= 0) {
      return null;
    }
    return this._buildResult(item, relevanceScore, matchDetails, originalQuery, cached.fields);
  }

  _buildResult(item, relevanceScore, matchDetails, originalQuery, fields) {
    const { title, content } = fields || getItemFields(item);
    return {
      ...item,
      relevanceScore,
      matchDetails,
      searchQuery: originalQuery,
      type: detectItemType(item),
      displayTitle: title || '未命名',
      displayContent: content ? `${content.substring(0, 100)}...` : '',
    };
  }

  _scoreFuzzyEntry(entry, cached, normalizedQuery, originalQuery) {
    const item = entry.item;
    const content = cached.searchableContent;
    let relevanceScore = 0;
    const matchDetails = {
      titleMatch: false,
      contentMatch: false,
      matches: [],
      tagsMatch: false,
      pathMatch: false,
    };

    if (cached.titleLower && fuzzySubsequenceMatch(cached.titleLower, normalizedQuery)) {
      relevanceScore += 10;
      matchDetails.titleMatch = true;
    }

    if (cached.searchableContentLower && cached.searchableContentLower.includes(normalizedQuery)) {
      const contentScan = scanContentMatches(
        content,
        cached.searchableContentLower,
        normalizedQuery,
        originalQuery,
        this.maxContentMatches,
      );
      if (contentScan.count > 0) {
        relevanceScore += 5 + contentScan.count;
        matchDetails.contentMatch = true;
        matchDetails.matches.push(...contentScan.matches);
      }
    }

    cached.tagsLower.forEach(tagLower => {
      if (fuzzySubsequenceMatch(tagLower, normalizedQuery)) {
        relevanceScore += 3;
        matchDetails.tagsMatch = true;
      }
    });

    if (cached.pathLower && fuzzySubsequenceMatch(cached.pathLower, normalizedQuery)) {
      relevanceScore += 2;
      matchDetails.pathMatch = true;
    }

    if (relevanceScore <= 0) {
      return null;
    }
    return this._buildResult(item, relevanceScore, matchDetails, originalQuery, cached.fields);
  }

  _cachedFields(item) {
    const fields = getItemFields(item);
    const searchableContent = fields.searchText || fields.content;
    return {
      fields,
      titleLower: normalizeSearchText(fields.title),
      contentLower: normalizeSearchText(fields.content),
      searchableContent,
      searchableContentLower: normalizeSearchText(searchableContent),
      tagsLower: fields.tags.map(tag => normalizeSearchText(tag)),
      pathLower: normalizeSearchText(fields.path),
    };
  }

  _appendRelatedNotes(results) {
    if (!Array.isArray(results) || results.length === 0) {
      return results;
    }
    const hasWikiReference = results.some(
      result =>
        result &&
        detectItemType(result) === 'note' &&
        typeof result.content === 'string' &&
        result.content.includes('[['),
    );
    if (!hasWikiReference) {
      return results;
    }
    const finalResults = [...results];
    const firstIndexById = new Map();
    finalResults.forEach((item, index) => {
      const id = resolveItemId(item);
      if (id !== null && !firstIndexById.has(id)) {
        firstIndexById.set(id, index);
      }
    });

    const noteTitleMap = new Map();
    this.bySlot.forEach(entry => {
      if (detectItemType(entry.item) !== 'note') {
        return;
      }
      const { title } = getItemFields(entry.item);
      const normalized = normalizeWikiTitle(title);
      if (normalized && !noteTitleMap.has(normalized)) {
        noteTitleMap.set(normalized, entry.item);
      }
    });

    const resultSnapshot = [...results];
    resultSnapshot.forEach(result => {
      if (!result || detectItemType(result) !== 'note' || !result.content) {
        return;
      }
      extractWikiLinkTitles(result.content).forEach(linkedTitle => {
        const linkedNote = noteTitleMap.get(normalizeWikiTitle(linkedTitle));
        if (!linkedNote) {
          return;
        }
        const linkedId = resolveItemId(linkedNote);
        if (linkedId !== null && firstIndexById.has(linkedId)) {
          return;
        }
        if (linkedId !== null) {
          firstIndexById.set(linkedId, finalResults.length);
        }
        const linkedFields = getItemFields(linkedNote);
        finalResults.push({
          ...linkedNote,
          relevanceScore: 1,
          matchDetails: {
            isRelated: true,
            relatedTo: result.displayTitle,
          },
          type: 'note',
          displayTitle: linkedFields.title || '未命名',
          displayContent: linkedFields.content ? `${linkedFields.content.substring(0, 100)}...` : '',
        });
      });
    });

    return finalResults;
  }

  /**
   * 在已同步的索引上执行搜索。
   * @param {string} query
   * @param {{scope?: string, operators?: Object, limit?: number}} [options]
   * @returns {Array<Object>}
   */
  search(query, options = {}) {
    const { scope = 'all', operators = {}, limit = 0 } = options;
    const originalQuery = String(query === null || query === undefined ? '' : query).trim();
    if (!originalQuery) {
      return [];
    }
    this.queryCount += 1;

    const normalizedQuery = normalizeSearchText(originalQuery).replace(/\s+/g, ' ').trim();
    const terms = normalizedQuery.split(' ').filter(Boolean);
    if (terms.length === 0) {
      return [];
    }

    const slots = this._candidateSlots(terms);
    const results = [];

    for (let i = 0; i < slots.length; i += 1) {
      const entry = this.bySlot.get(slots[i]);
      if (!entry) {
        continue;
      }
      const item = entry.item;
      if (!matchesScope(item, scope)) {
        continue;
      }
      if (!matchesOperators(item, operators)) {
        continue;
      }
      const cached = entry.cached || (entry.cached = this._cachedFields(item));
      const scored = this._scoreCandidateEntry(entry, cached, terms, originalQuery);
      if (scored) {
        results.push(scored);
      }
    }

    let finalResults = results;
    if (finalResults.length === 0) {
      // 精确候选为空时回退旧版模糊匹配。先用字符 posting 求交缩小候选：
      // 任意模糊命中都必须包含查询中的全部字符，因此交集是安全的超集。
      const charPostings = [];
      const seenChars = new Set();
      let missingChar = false;
      for (let i = 0; i < normalizedQuery.length; i += 1) {
        const ch = normalizedQuery[i];
        if (!isSearchableCode(normalizedQuery.charCodeAt(i)) || seenChars.has(ch)) {
          continue;
        }
        seenChars.add(ch);
        const posting = this.postings.get(`c:${ch}`);
        if (!posting) {
          missingChar = true;
          break;
        }
        charPostings.push(posting);
      }

      if (!missingChar) {
        let fuzzySlots;
        if (charPostings.length === 0) {
          fuzzySlots = Array.from(this.bySlot.keys());
        } else {
          charPostings.sort((a, b) => a.size - b.size);
          const smallest = charPostings[0];
          fuzzySlots = [];
          smallest.forEach(slot => {
            for (let i = 1; i < charPostings.length; i += 1) {
              if (!charPostings[i].has(slot)) {
                return;
              }
            }
            fuzzySlots.push(slot);
          });
        }

        const fuzzy = [];
        for (let i = 0; i < fuzzySlots.length; i += 1) {
          const entry = this.bySlot.get(fuzzySlots[i]);
          if (!entry) {
            continue;
          }
          if (!matchesScope(entry.item, scope) || !matchesOperators(entry.item, operators)) {
            continue;
          }
          const cached = entry.cached || (entry.cached = this._cachedFields(entry.item));
          const scored = this._scoreFuzzyEntry(entry, cached, normalizedQuery, originalQuery);
          if (scored) {
            fuzzy.push(scored);
          }
        }
        finalResults = fuzzy;
      }
    }

    finalResults = this._appendRelatedNotes(finalResults);
    finalResults.sort((a, b) => b.relevanceScore - a.relevanceScore);
    return limit > 0 ? finalResults.slice(0, limit) : finalResults;
  }

  /** 同步数据源后执行搜索（最常用入口）。 */
  searchItems(items, query, options = {}) {
    this.sync(items);
    return this.search(query, options);
  }
}

let sharedEngine = null;

/** 模块级单例：供 searchSlice 跨查询复用倒排索引。 */
export const getSharedLocalSearchEngine = () => {
  if (!sharedEngine) {
    sharedEngine = new LocalSearchEngine();
  }
  return sharedEngine;
};

/** 重置单例（测试 / 内存回收用）。 */
export const resetSharedLocalSearchEngine = () => {
  sharedEngine = new LocalSearchEngine();
};

/** 兼容旧 performLocalSearch 签名的入口。 */
export const performLocalSearch = (
  allData,
  query,
  scope = 'all',
  operators = {},
  engine = getSharedLocalSearchEngine(),
) => engine.searchItems(allData, query, { scope, operators });

export const createLocalSearchEngine = (options = {}) => new LocalSearchEngine(options);

export default {
  LocalSearchEngine,
  createLocalSearchEngine,
  performLocalSearch,
  getSharedLocalSearchEngine,
  resetSharedLocalSearchEngine,
  detectItemType,
  normalizeSearchText,
  fuzzySubsequenceMatch,
  tokenizeQueryTerm,
};
