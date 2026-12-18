/**
 * 搜索结果高亮（NA-SEARCH-04）。
 *
 * 本地搜索结果在 `matchDetails.matches[].context` 里已带 ±30 字符上下文，
 * 旧界面只渲染 `excerpt` 或正文前 100 字，关键词淹没在文本里。
 * 这里提供纯函数：从结果中取展示片段，并把查询词切成高亮/非高亮段。
 */

const asText = value => (value === null || value === undefined ? '' : String(value));

/**
 * 把文本按查询词切段（大小写不敏感，支持多次出现）。
 * @param {string} text
 * @param {string} query
 * @returns {Array<{text: string, highlight: boolean}>}
 */
export const buildHighlightSegments = (text, query) => {
  const source = asText(text);
  if (!source) {
    return [];
  }
  const needle = asText(query).trim();
  if (!needle) {
    return [{ text: source, highlight: false }];
  }

  const lowerSource = source.toLowerCase();
  const lowerNeedle = needle.toLowerCase();
  const segments = [];
  let cursor = 0;

  while (cursor < source.length) {
    const found = lowerSource.indexOf(lowerNeedle, cursor);
    if (found === -1) {
      break;
    }
    if (found > cursor) {
      segments.push({ text: source.slice(cursor, found), highlight: false });
    }
    segments.push({
      text: source.slice(found, found + needle.length),
      highlight: true,
    });
    cursor = found + needle.length;
  }

  if (cursor < source.length) {
    segments.push({ text: source.slice(cursor), highlight: false });
  }

  return segments.length > 0 ? segments : [{ text: source, highlight: false }];
};

/**
 * 取结果项的展示片段：
 * 1. 优先使用本地搜索的 `matchDetails.matches[0].context`（摘要本身就是围绕命中的）；
 * 2. 兼容服务端/旧数据直接给出的 `matches[0].text/snippet`；
 * 3. 回退 `excerpt` 或正文前 N 字符。
 *
 * @param {Object} item 搜索结果
 * @param {number} fallbackLength 回退截断长度
 * @returns {string}
 */
export const getSearchResultSnippet = (item, fallbackLength = 100) => {
  const matchGroups = [item?.matchDetails?.matches, item?.matches];
  for (const group of matchGroups) {
    if (!Array.isArray(group) || group.length === 0) {
      continue;
    }
    const first = group[0];
    const context = typeof first === 'string'
      ? first
      : first?.context || first?.text || first?.snippet;
    if (context) {
      return asText(context);
    }
  }

  if (item?.excerpt) {
    return asText(item.excerpt);
  }
  return asText(item?.content).slice(0, Math.max(0, fallbackLength));
};
