import {
  LocalSearchEngine,
  detectItemType,
  performLocalSearch,
  resetSharedLocalSearchEngine,
  tokenizeQueryTerm,
} from '../localSearchEngine';

const note = (id, title, content = '', extra = {}) => ({
  _id: id,
  id,
  title,
  content,
  sourceType: 'note',
  ...extra,
});

describe('localSearchEngine 基础检索', () => {
  test('命中标题、正文、标签并返回兼容旧接口的结果形状', () => {
    const engine = new LocalSearchEngine();
    const items = [
      note('n1', '周会纪要', '讨论周会发布计划与排期', { tags: ['工作'], updated_at: '2026-12-01' }),
      note('n2', '购物清单', '牛奶、面包', { tags: ['生活'] }),
      note('n3', '别的笔记', '没有相关内容', { tags: ['工作'] }),
    ];

    const titleResults = engine.searchItems(items, '周会');
    expect(titleResults).toHaveLength(1);
    expect(titleResults[0]).toMatchObject({
      _id: 'n1',
      type: 'note',
      displayTitle: '周会纪要',
      searchQuery: '周会',
      matchDetails: expect.objectContaining({
        titleMatch: true,
        contentMatch: true,
      }),
    });
    expect(titleResults[0].displayContent).toBe('讨论周会发布计划与排期...');
    expect(titleResults[0].relevanceScore).toBeGreaterThan(10);

    const tagResults = engine.searchItems(items, '工作');
    expect(tagResults.map(item => item._id).sort()).toEqual(['n1', 'n3']);

    const contentResults = engine.searchItems(items, '面包');
    expect(contentResults.map(item => item._id)).toEqual(['n2']);
  });

  test('支持中英文子串与单字符查询', () => {
    const engine = new LocalSearchEngine();
    const items = [
      note('n1', 'Project Plan', 'Alpha beta content'),
      note('n2', '普通笔记', '包含量子纠缠关键词'),
    ];
    expect(engine.searchItems(items, 'plan').map(item => item._id)).toEqual(['n1']);
    expect(engine.searchItems(items, 'ject').map(item => item._id)).toEqual(['n1']);
    expect(engine.searchItems(items, 'p').map(item => item._id)).toEqual(['n1']);
    expect(engine.searchItems(items, '量').map(item => item._id)).toEqual(['n2']);
    expect(tokenizeQueryTerm('周会')).toEqual(['b:周会']);
    expect(tokenizeQueryTerm('a')).toEqual(['c:a']);
    expect(tokenizeQueryTerm('AB')).toEqual(['b:ab']);
  });

  test('多词查询按 AND 语义匹配', () => {
    const engine = new LocalSearchEngine();
    const items = [
      note('n1', '周会纪要', '讨论发布计划'),
      note('n2', '周会记录', '只有议程'),
    ];
    expect(engine.searchItems(items, '周会 发布').map(item => item._id)).toEqual(['n1']);
    expect(engine.searchItems(items, '不存在 周会')).toEqual([]);
  });

  test('精确候选为空时回退子序列模糊匹配', () => {
    const engine = new LocalSearchEngine();
    const items = [note('n1', '周会记录', '记录'), note('n2', '其他', '内容')];
    // “周记”不是“周会记录”的连续子串，但字符按顺序出现。
    expect(engine.searchItems(items, '周记').map(item => item._id)).toEqual(['n1']);
  });

  test('自动补充 wiki 关联笔记', () => {
    const engine = new LocalSearchEngine();
    const items = [
      note('n1', '项目计划', '计划正文'),
      note('n2', '周报', '本周参见 [[项目计划|计划书]]'),
      note('n3', '无关', '没有引用'),
    ];
    const results = engine.searchItems(items, '周报');
    expect(results.map(item => item._id)).toEqual(['n2', 'n1']);
    expect(results[1]).toMatchObject({
      relevanceScore: 1,
      matchDetails: {
        isRelated: true,
        relatedTo: '周报',
      },
    });
  });
});

describe('localSearchEngine 过滤与操作符', () => {
  const items = [
    note('n1', '周会', '工作内容', { tags: ['工作'] }),
    note('n2', 'project.pdf', '项目文件', { sourceType: 'file', type: 'pdf', tags: ['项目'] }),
    note('n3', '提醒', '提交周报', { sourceType: 'reminder', reminder: '提交周报' }),
    note('n4', '引用笔记', '链接到 [[周会|会议]]', { tags: ['工作'] }),
  ];

  test('scope 与 is/tag 操作符', () => {
    const engine = new LocalSearchEngine();
    engine.sync(items);
    expect(engine.search('周', { scope: 'reminder' }).map(item => item._id)).toEqual(['n3']);
    expect(engine.search('项目', { operators: { is: 'pdf' } }).map(item => item._id)).toEqual(['n2']);
    expect(engine.search('周', { operators: { tag: '工作' } }).map(item => item._id)).toEqual(['n1', 'n4']);
  });

  test('linked-to 操作符支持别名与锚点', () => {
    const engine = new LocalSearchEngine();
    engine.sync(items);
    const results = engine.search('链接', { operators: { linkedTo: '周会' } });
    // n4 命中正文，n1 作为 wiki 关联笔记自动补充。
    expect(results.map(item => item._id)).toEqual(['n4', 'n1']);
    expect(results[1].matchDetails).toMatchObject({ isRelated: true });
    expect(engine.search('链接', { operators: { linkedTo: '不存在' } })).toEqual([]);
  });

  test('limit 限制返回条数', () => {
    const engine = new LocalSearchEngine();
    engine.sync(items);
    expect(engine.search('周', {}).length).toBeGreaterThan(1);
    expect(engine.search('周', { limit: 1 })).toHaveLength(1);
  });
});

describe('localSearchEngine 增量索引', () => {
  test('sync 跳过未变化条目并清理已删除条目', () => {
    const engine = new LocalSearchEngine();
    const first = [
      note('n1', '第一条', '旧内容'),
      note('n2', '第二条', '保留内容'),
    ];
    engine.sync(first);
    expect(engine.size).toBe(2);

    const second = [
      { ...first[0], title: '第一条', content: '新内容' },
      first[1],
    ];
    // 伪造 updated_at 变化以触发重建
    second[0].updated_at = '2026-12-27T00:00:00.000Z';
    engine.sync(second);
    expect(engine.size).toBe(2);
    expect(engine.search('旧内容')).toEqual([]);
    expect(engine.search('新内容').map(item => item._id)).toEqual(['n1']);

    engine.sync([second[0]]);
    expect(engine.size).toBe(1);
    expect(engine.search('保留内容')).toEqual([]);
  });

  test('upsert 与 remove 单条维护', () => {
    const engine = new LocalSearchEngine();
    engine.upsert(note('a', 'Alpha', '旧正文'));
    expect(engine.search('Alpha').map(item => item._id)).toEqual(['a']);
    engine.upsert(note('a', 'Alpha', '新正文'));
    expect(engine.search('旧正文')).toEqual([]);
    expect(engine.search('新正文').map(item => item._id)).toEqual(['a']);
    expect(engine.remove('a')).toBe(true);
    expect(engine.search('Alpha')).toEqual([]);
    expect(engine.remove('a')).toBe(false);
  });

  test('兼容旧 performLocalSearch 入口与 resetShared', () => {
    resetSharedLocalSearchEngine();
    const results = performLocalSearch(
      [note('x', '共享引擎', '内容')],
      '共享',
    );
    expect(results.map(item => item._id)).toEqual(['x']);
    resetSharedLocalSearchEngine();
  });

  test('detectItemType 保留旧推断规则', () => {
    expect(detectItemType({ title: 'a.pdf' })).toBe('pdf');
    expect(detectItemType({ sourceType: 'reminder', reminder: 'x' })).toBe('reminder');
    expect(detectItemType({ title: '普通' })).toBe('note');
  });

  test('searchText 派生全文（PDF/OCR/批注/附件）可命中且保留原正文展示', () => {
    const engine = new LocalSearchEngine();
    const items = [
      note('n1', '扫描件', '', {
        searchText: '正文\n手写识别关键词\nPDF 批注内容',
      }),
    ];
    const results = engine.searchItems(items, '手写识别');
    expect(results.map(item => item._id)).toEqual(['n1']);
    expect(results[0].displayContent).toBe('');
    expect(results[0].matchDetails.contentMatch).toBe(true);
    expect(results[0].matchDetails.matches[0].context).toContain('手写识别关键词');
  });

  test('searchText 更新会触发重新索引', () => {
    const engine = new LocalSearchEngine();
    engine.sync([note('n1', '标题', '', { searchText: '旧派生文本' })]);
    expect(engine.search('旧派生').map(item => item._id)).toEqual(['n1']);
    engine.sync([note('n1', '标题', '', { searchText: '新派生文本' })]);
    expect(engine.search('旧派生')).toEqual([]);
    expect(engine.search('新派生').map(item => item._id)).toEqual(['n1']);
  });
});
