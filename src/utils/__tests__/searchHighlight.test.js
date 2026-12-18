/**
 * 搜索结果高亮与摘要片段（NA-SEARCH-04）。
 */
const {
  buildHighlightSegments,
  getSearchResultSnippet,
} = require('../searchHighlight');

describe('buildHighlightSegments', () => {
  test('中文查询词切成高亮/非高亮段', () => {
    expect(buildHighlightSegments('周会纪要：讨论发布计划', '发布')).toEqual([
      { text: '周会纪要：讨论', highlight: false },
      { text: '发布', highlight: true },
      { text: '计划', highlight: false },
    ]);
  });

  test('大小写不敏感，且保留原文大小写', () => {
    expect(buildHighlightSegments('ZeroIsle Notes', 'zeroisle')).toEqual([
      { text: 'ZeroIsle', highlight: true },
      { text: ' Notes', highlight: false },
    ]);
  });

  test('同一查询词多次出现全部高亮', () => {
    expect(buildHighlightSegments('标签 标签', '标签')).toEqual([
      { text: '标签', highlight: true },
      { text: ' ', highlight: false },
      { text: '标签', highlight: true },
    ]);
  });

  test('空查询、未命中与空文本安全降级', () => {
    expect(buildHighlightSegments('正文', '')).toEqual([
      { text: '正文', highlight: false },
    ]);
    expect(buildHighlightSegments('正文', '不存在')).toEqual([
      { text: '正文', highlight: false },
    ]);
    expect(buildHighlightSegments('', '关键词')).toEqual([]);
    expect(buildHighlightSegments(null, '关键词')).toEqual([]);
  });
});

describe('getSearchResultSnippet', () => {
  test('优先使用本地搜索的 matchDetails.matches[0].context', () => {
    expect(getSearchResultSnippet({
      content: '很长的正文',
      matchDetails: {
        matches: [{ context: '围绕关键词的上下文', highlight: '关键词' }],
      },
    })).toBe('围绕关键词的上下文');
  });

  test('兼容服务端 matches 的 text/snippet 与字符串形式', () => {
    expect(getSearchResultSnippet({
      matches: [{ text: '服务端摘要' }],
    })).toBe('服务端摘要');
    expect(getSearchResultSnippet({
      matches: [{ snippet: '服务端片段' }],
    })).toBe('服务端片段');
    expect(getSearchResultSnippet({ matches: ['字符串匹配'] })).toBe('字符串匹配');
  });

  test('回退 excerpt 与正文截断', () => {
    expect(getSearchResultSnippet({ excerpt: '后端摘要' })).toBe('后端摘要');
    expect(getSearchResultSnippet({ content: '一二三四五六七八九十' }, 4)).toBe('一二三四');
    expect(getSearchResultSnippet(null)).toBe('');
  });
});
