/**
 * 块引用索引（NA-EDIT-04）。
 *
 * 历史实现 `addBlockIdsToMarkdown` 在每次保存时给每个非空行追加 `^xxxxxx`，
 * 这些标记会真的写进正文：标题、列表、表格全部被污染，块 ID 还会随保存变化。
 * 现在改为「派生索引」：块 ID 由笔记 id + 行内容 + 同文重复序号稳定哈希得到，
 * 不写入正文；旧笔记里已经存在的显式 `^id` 仍然识别并优先使用。
 */

const BLOCK_ID_LENGTH = 6;

/** FNV-1a 32 位哈希，输出固定长度 base36。仅用于块锚点，不用于安全场景。 */
const hashBlockText = text => {
  let hash = 0x811c9dc5;
  for (let index = 0; index < text.length; index += 1) {
    hash ^= text.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193);
  }
  const value = (hash >>> 0).toString(36);
  return value.padStart(BLOCK_ID_LENGTH, '0').slice(-BLOCK_ID_LENGTH);
};

/** 去掉行尾旧格式的显式块标记，返回可展示/可检索的正文。 */
export const stripBlockMarker = line =>
  String(line == null ? '' : line).replace(/\s+\^([A-Za-z0-9]+)\s*$/, '');

/**
 * 为一篇 Markdown 正文建立块索引。
 *
 * - 空行、代码块内的行不产生块；
 * - 行尾已有 `^abc123` 时沿用该 id（兼容旧数据），正文返回去掉标记后的内容；
 * - 其余块使用稳定哈希，同一行重复出现时通过序号区分；
 * - `noteId` 参与哈希，避免不同笔记中相同句子产生相同引用。
 *
 * @param {string} markdownContent 正文
 * @param {string} noteId 笔记 id（本地 _id 或服务端 id 均可）
 * @returns {{id: string, content: string, lineIndex: number}[]}
 */
export const buildBlockIndex = (markdownContent, noteId = '') => {
  if (!markdownContent || typeof markdownContent !== 'string') {
    return [];
  }

  const blocks = [];
  const occurrences = new Map();
  const lines = markdownContent.split('\n');
  let inCodeBlock = false;

  lines.forEach((line, lineIndex) => {
    const trimmed = line.trim();
    if (trimmed.startsWith('```')) {
      inCodeBlock = !inCodeBlock;
      return;
    }
    if (inCodeBlock || !trimmed) {
      return;
    }

    const markerMatch = line.match(/\s\^([A-Za-z0-9]+)\s*$/);
    const content = (markerMatch ? line.slice(0, markerMatch.index) : line).trim();
    if (!content) {
      return;
    }

    const key = `${noteId}\u0000${content}`;
    const occurrence = occurrences.get(key) || 0;
    occurrences.set(key, occurrence + 1);

    const id = markerMatch
      ? markerMatch[1]
      : hashBlockText(`${key}\u0000${occurrence}`);

    blocks.push({id, content, lineIndex});
  });

  return blocks;
};

/** 在一篇正文里按块 id 查找块；找不到返回 null。 */
export const findBlockById = (markdownContent, noteId, blockId) => {
  if (!blockId) {
    return null;
  }
  return (
    buildBlockIndex(markdownContent, noteId).find(block => block.id === blockId) ||
    null
  );
};

export default {buildBlockIndex, findBlockById, stripBlockMarker};
