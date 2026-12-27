import {
  extractWikiLinkOccurrences,
  extractWikiTargets,
  extractWikiLinkTitles,
  findIncomingWikiLinks,
  noteLinksTo,
  normalizeWikiTitle,
  parseWikiLinkInner,
  resolveWikiLinks,
} from '../wikiLinks';

describe('wikiLinks 解析', () => {
  test('解析基础、别名、锚点与自锚点', () => {
    expect(parseWikiLinkInner('项目计划')).toMatchObject({
      target: '项目计划',
      heading: '',
      alias: '',
      display: '项目计划',
      normalizedTarget: '项目计划',
      isSelfAnchor: false,
    });
    expect(parseWikiLinkInner('项目计划|计划书')).toMatchObject({
      target: '项目计划',
      alias: '计划书',
      display: '计划书',
    });
    expect(parseWikiLinkInner('项目计划#里程碑')).toMatchObject({
      target: '项目计划',
      heading: '里程碑',
      display: '项目计划',
    });
    expect(parseWikiLinkInner('项目计划#里程碑|查看')).toMatchObject({
      target: '项目计划',
      heading: '里程碑',
      alias: '查看',
      display: '查看',
    });
    expect(parseWikiLinkInner('#本地小节')).toMatchObject({
      target: '',
      heading: '本地小节',
      isSelfAnchor: true,
      display: '本地小节',
    });
  });

  test('拒绝空链接、跨行与嵌套括号', () => {
    expect(parseWikiLinkInner('')).toBeNull();
    expect(parseWikiLinkInner('   ')).toBeNull();
    expect(parseWikiLinkInner('a\nb')).toBeNull();
    expect(parseWikiLinkInner('a[b')).toBeNull();
    expect(parseWikiLinkInner('a]b')).toBeNull();
    expect(parseWikiLinkInner('#')).toBeNull();
  });

  test('标题归一化忽略大小写、全半角与多余空白', () => {
    expect(normalizeWikiTitle('  Project   Plan ')).toBe('project plan');
    expect(normalizeWikiTitle('ＡＢＣ　笔记')).toBe('abc 笔记');
  });
});

describe('wikiLinks 提取', () => {
  test('提取出现位置、别名与上下文', () => {
    const content = '前面内容 [[目标笔记|别名]] 后面还有 [[目标笔记#小节]]。';
    const occurrences = extractWikiLinkOccurrences(content);
    expect(occurrences).toHaveLength(2);
    expect(occurrences[0]).toMatchObject({
      target: '目标笔记',
      alias: '别名',
      display: '别名',
      start: 5,
    });
    expect(occurrences[1]).toMatchObject({
      target: '目标笔记',
      heading: '小节',
      display: '目标笔记',
    });
    expect(occurrences[0].context).toContain('[[目标笔记|别名]]');
  });

  test('去重目标保留首次写法', () => {
    const content = '[[Alpha]] [[alpha|小写]] [[Beta#X]] [[#本地]]';
    expect(extractWikiTargets(content)).toEqual([
      expect.objectContaining({ target: 'Alpha', normalizedTarget: 'alpha' }),
      expect.objectContaining({ target: 'Beta', headings: ['X'] }),
    ]);
    expect(extractWikiLinkTitles(content)).toEqual(['Alpha', 'Beta']);
  });

  test('默认跳过围栏代码块与行内代码中的伪链接', () => {
    const content = [
      '真实链接 [[A]]',
      '`[[Inline]]` 不在行内代码外',
      '```js',
      'const ref = "[[Fenced]]";',
      '```',
      '~~~',
      '[[TildeFence]]',
      '~~~',
      '末尾 [[B]]',
    ].join('\n');

    expect(extractWikiLinkTitles(content)).toEqual(['A', 'B']);
    expect(extractWikiLinkTitles(content, { includeCode: true })).toEqual([
      'A',
      'Inline',
      'Fenced',
      'TildeFence',
      'B',
    ]);
  });

  test('非法双链不会吞掉后续合法链接', () => {
    const content = '[[跨行\n内容]] 与 [[合法]]';
    expect(extractWikiLinkTitles(content)).toEqual(['合法']);
  });

  test('noteLinksTo 支持别名、大小写与锚点', () => {
    expect(noteLinksTo('参见 [[Project Plan|计划]]', 'project plan')).toBe(true);
    expect(noteLinksTo('参见 [[Project Plan#目标]]', 'PROJECT  PLAN')).toBe(true);
    expect(noteLinksTo('`[[Project Plan]]`', 'Project Plan')).toBe(false);
    expect(noteLinksTo('参见 [[Project Planner]]', 'Project Plan')).toBe(false);
  });
});

describe('wikiLinks 反链与解析', () => {
  const notes = [
    { _id: 'n1', title: '项目计划', content: '' },
    { _id: 'n2', title: '周报', content: '本周推进 [[项目计划]] 与 [[项目计划#里程碑|节点]]。' },
    { _id: 'n3', title: '架构', content: '参考 [[未知笔记]] 和 [[周报]]。' },
    { _id: 'n4', title: '已删除', content: '[[项目计划]]', is_deleted: true },
  ];

  test('findIncomingWikiLinks 返回反链与上下文', () => {
    const incoming = findIncomingWikiLinks(notes, '项目计划');
    expect(incoming).toHaveLength(1);
    expect(incoming[0].noteId).toBe('n2');
    expect(incoming[0].occurrences).toHaveLength(2);
    expect(incoming[0].context).toContain('[[项目计划]]');
  });

  test('findIncomingWikiLinks 支持排除自身与忽略代码', () => {
    const withSelf = [
      ...notes,
      { _id: 'n5', title: '自引用', content: '[[项目计划]] `[[项目计划]]` [[项目计划]]' },
    ];
    const incoming = findIncomingWikiLinks(withSelf, '项目计划', { excludeId: 'n2' });
    expect(incoming.map(item => item.noteId)).toEqual(['n5']);
    expect(incoming[0].occurrences).toHaveLength(2);
  });

  test('resolveWikiLinks 分出已解析与未解析链接', () => {
    const { links, unresolved } = resolveWikiLinks(notes[2].content, notes);
    expect(links.map(item => item.target)).toEqual(['未知笔记', '周报']);
    expect(links[0].note).toBeNull();
    expect(links[1].note).toMatchObject({ _id: 'n2', title: '周报' });
    expect(unresolved.map(item => item.target)).toEqual(['未知笔记']);
  });
});
