/**
 * AUD-A-005：本地版本对比的逐行 diff。
 */
const { buildUnifiedDiff } = require('../simpleDiff');

describe('buildUnifiedDiff', () => {
  test('标记新增与删除行', () => {
    const lines = buildUnifiedDiff('a\nb', 'a\nc', {
      fromLabel: 'v1',
      toLabel: 'v2',
    });

    expect(lines[0]).toBe('--- v1');
    expect(lines[1]).toBe('+++ v2');
    expect(lines).toContain(' a');
    expect(lines).toContain('-b');
    expect(lines).toContain('+c');
  });

  test('相同内容只有上下文行', () => {
    const lines = buildUnifiedDiff('a\nb', 'a\nb');
    expect(lines.filter(line => line.startsWith('+'))).toHaveLength(1); // +++ 头
    expect(lines.filter(line => line.startsWith('-'))).toHaveLength(1); // --- 头
    expect(lines).toEqual(['--- from', '+++ to', ' a', ' b']);
  });

  test('空文本按一行处理，不抛错', () => {
    expect(() => buildUnifiedDiff('', '')).not.toThrow();
    expect(buildUnifiedDiff(null, undefined)).toEqual([
      '--- from',
      '+++ to',
      ' ',
    ]);
  });
});
