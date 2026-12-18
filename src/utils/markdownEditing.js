/**
 * Markdown 编辑辅助（NA-EDIT 笔记核心体验优化）。
 *
 * 纯函数，不依赖 React/RN，便于单测：
 * - toggleMarkdownTask：预览里的任务复选框回写正文（与预览渲染共用同一行口径）；
 * - applyMarkdownListContinuation：编辑器中回车自动续写列表/任务/引用；
 * - normalizeOpenableMarkdownLink：仅允许安全协议的外部链接。
 */

// 与 AdvancedMarkdownPreview 的任务行解析保持同一口径：
// indent + bullet(-/*/+) + spaces + [ ]/[x]/[X] + spaces + text
export const MARKDOWN_TASK_LINE_PATTERN =
  /^(\s*)([-*+])(\s+)\[([ xX])\](\s+)(.*)$/;

/**
 * 按 taskId（预览按出现顺序生成 task-1、task-2…）切换对应任务行。
 * 找不到或 taskId 非法时原样返回 content。
 */
export const toggleMarkdownTask = (content, taskId, checked) => {
  if (typeof content !== 'string') {
    return content;
  }
  const matchedId = /^task-(\d+)$/.exec(String(taskId == null ? '' : taskId));
  if (!matchedId) {
    return content;
  }
  const targetIndex = Number(matchedId[1]);
  if (!Number.isInteger(targetIndex) || targetIndex < 1) {
    return content;
  }
  const lines = content.split('\n');
  let taskIndex = 0;
  let changed = false;
  for (let index = 0; index < lines.length; index += 1) {
    const match = MARKDOWN_TASK_LINE_PATTERN.exec(lines[index]);
    if (!match) {
      continue;
    }
    taskIndex += 1;
    if (taskIndex !== targetIndex) {
      continue;
    }
    const mark = checked ? 'x' : ' ';
    lines[index] = `${match[1]}${match[2]}${match[3]}[${mark}]${match[5]}${match[6]}`;
    changed = true;
    break;
  }
  return changed ? lines.join('\n') : content;
};

const isInsideFencedCode = (content, offset) => {
  const before = content.slice(0, offset);
  const fences = before.match(/^\s*(```|~~~)/gm);
  return Boolean(fences && fences.length % 2 === 1);
};

const findContinuationMarker = line => {
  const indentMatch = /^(\s*)/.exec(line);
  const indent = indentMatch ? indentMatch[1] : '';
  const rest = line.slice(indent.length);

  const taskMatch = /^([-*+])\s+\[[ xX]\]\s?(.*)$/.exec(rest);
  if (taskMatch) {
    return {
      marker: `${taskMatch[1]} [ ] `,
      body: taskMatch[2],
      indent,
    };
  }
  const bulletMatch = /^([-*+])\s+(.*)$/.exec(rest);
  if (bulletMatch) {
    return {
      marker: `${bulletMatch[1]} `,
      body: bulletMatch[2],
      indent,
    };
  }
  const orderedMatch = /^(\d+)([.)])\s+(.*)$/.exec(rest);
  if (orderedMatch) {
    const nextNumber = Number(orderedMatch[1]) + 1;
    return {
      marker: `${nextNumber}${orderedMatch[2]} `,
      body: orderedMatch[3],
      indent,
    };
  }
  const quoteMatch = /^>\s?(.*)$/.exec(rest);
  if (quoteMatch) {
    return {
      marker: '> ',
      body: quoteMatch[1],
      indent,
    };
  }
  return null;
};

/**
 * 检测「用户刚插入了一个换行符」并根据上一行续写列表标记。
 *
 * 只在 nextContent 恰好比 previousContent 多一个 `\n` 时生效（粘贴/删除不处理）；
 * 空列表项再回车会退出列表（移除该行标记）；代码围栏内不续写。
 *
 * @returns {{content:string, selection:number}|null} null 表示未改变，调用方按原输入处理
 */
export const applyMarkdownListContinuation = (previousContent, nextContent) => {
  if (
    typeof previousContent !== 'string' ||
    typeof nextContent !== 'string' ||
    nextContent.length !== previousContent.length + 1
  ) {
    return null;
  }

  let insertAt = 0;
  while (
    insertAt < previousContent.length &&
    previousContent[insertAt] === nextContent[insertAt]
  ) {
    insertAt += 1;
  }
  if (nextContent[insertAt] !== '\n') {
    return null;
  }
  if (nextContent.slice(insertAt + 1) !== previousContent.slice(insertAt)) {
    return null;
  }
  if (isInsideFencedCode(previousContent, insertAt)) {
    return null;
  }

  const lineStart = previousContent.lastIndexOf('\n', insertAt - 1) + 1;
  const line = previousContent.slice(lineStart, insertAt);
  const continuation = findContinuationMarker(line);
  if (!continuation) {
    return null;
  }

  const { indent, marker, body } = continuation;
  if (!body.trim()) {
    // 空列表项回车：退出列表，去掉上一行标记与刚输入的空行，光标落在该空行开头。
    const tail = previousContent.slice(insertAt);
    const content = `${previousContent.slice(0, lineStart)}${tail}`;
    return {
      content,
      selection: lineStart,
    };
  }

  const insertion = `${indent}${marker}`;
  const content =
    nextContent.slice(0, insertAt + 1) +
    insertion +
    nextContent.slice(insertAt + 1);
  return {
    content,
    selection: insertAt + 1 + insertion.length,
  };
};

/**
 * 只允许 http/https/mailto 链接交给系统打开，避免自定义 scheme 注入。
 * @returns {string|null}
 */
export const normalizeOpenableMarkdownLink = value => {
  if (typeof value !== 'string') {
    return null;
  }
  const url = value.trim();
  if (!url) {
    return null;
  }
  const schemeMatch = /^([a-zA-Z][a-zA-Z0-9+.-]*):/.exec(url);
  if (!schemeMatch) {
    return null;
  }
  const scheme = schemeMatch[1].toLowerCase();
  if (scheme !== 'http' && scheme !== 'https' && scheme !== 'mailto') {
    return null;
  }
  return url;
};
