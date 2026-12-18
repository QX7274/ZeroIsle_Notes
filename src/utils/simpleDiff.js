/**
 * 轻量逐行差异（AUD-A-005 本地版本对比用）。
 * 输出与 DiffView 兼容的统一差异行：`+` 新增、`-` 删除、` ` 上下文。
 */

const MAX_DIFF_LINES = 2000;

/**
 * @param {string} fromText
 * @param {string} toText
 * @param {{fromLabel?: string, toLabel?: string}} [options]
 * @returns {string[]}
 */
export const buildUnifiedDiff = (fromText, toText, options = {}) => {
  const fromLabel = options.fromLabel || 'from';
  const toLabel = options.toLabel || 'to';
  const fromLines = String(fromText ?? '').split('\n');
  const toLines = String(toText ?? '').split('\n');

  if (fromLines.length > MAX_DIFF_LINES || toLines.length > MAX_DIFF_LINES) {
    return [
      `--- ${fromLabel}`,
      `+++ ${toLabel}`,
      ` 文本过长（${fromLines.length}/${toLines.length} 行），请缩小范围后对比`,
    ];
  }

  // LCS 动态规划，n*m 限制在 4M 以内（MAX_DIFF_LINES^2）。
  const dp = Array.from({ length: fromLines.length + 1 }, () =>
    new Array(toLines.length + 1).fill(0),
  );
  for (let i = fromLines.length - 1; i >= 0; i--) {
    for (let j = toLines.length - 1; j >= 0; j--) {
      dp[i][j] =
        fromLines[i] === toLines[j]
          ? dp[i + 1][j + 1] + 1
          : Math.max(dp[i + 1][j], dp[i][j + 1]);
    }
  }

  const lines = [`--- ${fromLabel}`, `+++ ${toLabel}`];
  let i = 0;
  let j = 0;
  while (i < fromLines.length && j < toLines.length) {
    if (fromLines[i] === toLines[j]) {
      lines.push(` ${fromLines[i]}`);
      i++;
      j++;
    } else if (dp[i + 1][j] >= dp[i][j + 1]) {
      lines.push(`-${fromLines[i]}`);
      i++;
    } else {
      lines.push(`+${toLines[j]}`);
      j++;
    }
  }
  while (i < fromLines.length) {
    lines.push(`-${fromLines[i]}`);
    i++;
  }
  while (j < toLines.length) {
    lines.push(`+${toLines[j]}`);
    j++;
  }

  return lines;
};

export default buildUnifiedDiff;
