/**
 * 搜索结果筛选/排序纯函数（NA-SEARCH-05）。
 */

const {
  applySearchResultFilters,
  getSearchResultType,
  matchesSearchContentType,
} = require('../searchResultFilters');

const filters = (overrides = {}) => ({
  contentType: 'all',
  tags: [],
  dateFrom: null,
  dateTo: null,
  sortBy: 'relevance',
  ...overrides,
});

describe('searchResultFilters', () => {
  it('识别真实笔记子类型，并把它们归入「笔记」', () => {
    expect(getSearchResultType({ note_type: 'pdf', type: 'note' })).toBe('pdf');
    expect(getSearchResultType({ type: 'Paged_Note' })).toBe('paged_note');

    expect(
      matchesSearchContentType({ type: 'paged_note' }, 'note'),
    ).toBe(true);
    expect(matchesSearchContentType({ type: 'pdf' }, 'note')).toBe(true);
    expect(matchesSearchContentType({ type: 'tag' }, 'note')).toBe(false);
    expect(
      matchesSearchContentType({ type: 'knowledge_node' }, 'knowledge'),
    ).toBe(true);
  });

  it('标签筛选兼容 id、name 与纯字符串三种形态', () => {
    const results = [
      { title: 'A', tags: [{ id: 'tag-1', name: '学习' }] },
      { title: 'B', tags: ['工作'] },
      { title: 'C' },
    ];

    expect(
      applySearchResultFilters(results, filters({ tags: ['tag-1'] })).map(
        item => item.title,
      ),
    ).toEqual(['A']);
    expect(
      applySearchResultFilters(results, filters({ tags: ['工作'] })).map(
        item => item.title,
      ),
    ).toEqual(['B']);
    expect(
      applySearchResultFilters(results, filters({ tags: ['学习'] })).map(
        item => item.title,
      ),
    ).toEqual(['A']);
  });

  it('日期区间按 createdAt/created_at 过滤，缺日期的结果被排除', () => {
    const results = [
      { title: '一月五日', created_at: '2026-01-05T10:00:00.000Z' },
      { title: '一月二十日', createdAt: '2026-01-20T10:00:00.000Z' },
      { title: '无日期' },
    ];

    const result = applySearchResultFilters(
      results,
      filters({ dateFrom: '2026-01-10', dateTo: '2026-01-31' }),
    );

    expect(result.map(item => item.title)).toEqual(['一月二十日']);
  });

  it('dateTo 包含当天结束前的时间', () => {
    const results = [
      { title: '当天深夜', created_at: '2026-01-10T23:30:00' },
      { title: '次日凌晨', created_at: '2026-01-11T00:30:00' },
    ];

    const result = applySearchResultFilters(
      results,
      filters({ dateTo: '2026-01-10' }),
    );

    expect(result.map(item => item.title)).toEqual(['当天深夜']);
  });

  it('支持按创建/更新时间与标题排序，默认保持相关度顺序', () => {
    const results = [
      { title: 'B', created_at: '2026-01-01', updated_at: '2026-01-03' },
      { title: 'A', created_at: '2026-01-02', updated_at: '2026-01-02' },
      { title: 'C', created_at: '2026-01-03', updated_at: '2026-01-01' },
    ];

    expect(
      applySearchResultFilters(results, filters({ sortBy: 'date_desc' })).map(
        item => item.title,
      ),
    ).toEqual(['C', 'A', 'B']);
    expect(
      applySearchResultFilters(results, filters({ sortBy: 'date_asc' })).map(
        item => item.title,
      ),
    ).toEqual(['B', 'A', 'C']);
    expect(
      applySearchResultFilters(results, filters({ sortBy: 'updated_desc' })).map(
        item => item.title,
      ),
    ).toEqual(['B', 'A', 'C']);
    expect(
      applySearchResultFilters(results, filters({ sortBy: 'title_asc' })).map(
        item => item.title,
      ),
    ).toEqual(['A', 'B', 'C']);
    expect(
      applySearchResultFilters(results, filters({ sortBy: 'relevance' })).map(
        item => item.title,
      ),
    ).toEqual(['B', 'A', 'C']);
  });

  it('不修改入参数组', () => {
    const results = [{ title: 'B' }, { title: 'A' }];
    const sorted = applySearchResultFilters(
      results,
      filters({ sortBy: 'title_asc' }),
    );

    expect(results.map(item => item.title)).toEqual(['B', 'A']);
    expect(sorted.map(item => item.title)).toEqual(['A', 'B']);
  });
});
