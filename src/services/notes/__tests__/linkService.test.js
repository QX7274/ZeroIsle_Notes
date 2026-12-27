import {
  findNoteByTitle,
  loadIncomingLinks,
  loadLinkGraph,
  loadOutgoingLinks,
  loadUnlinkedMentions,
} from '../linkService';

const makeRealm = (notes, { supportCI = true, supportContentPrefix = true } = {}) => ({
  objects: name => {
    if (name !== 'Note') {
      return [];
    }
    return {
      filtered: (predicate, ...args) => {
        if (predicate.includes('title ==[c]')) {
          if (!supportCI) {
            throw new Error('unsupported');
          }
          const needle = String(args[0]).toLowerCase();
          return notes.filter(
            n => !n.is_deleted && String(n.title).toLowerCase() === needle,
          );
        }
        if (predicate.includes('title ==')) {
          return notes.filter(
            n => !n.is_deleted && String(n.title) === String(args[0]),
          );
        }
        if (predicate.includes('content CONTAINS[c]')) {
          if (!supportContentPrefix) {
            throw new Error('unsupported');
          }
          const needle = String(args[0]).toLowerCase();
          return notes.filter(
            n => !n.is_deleted && String(n.content || '').toLowerCase().includes(needle),
          );
        }
        if (predicate.includes('is_deleted == false')) {
          return notes.filter(n => !n.is_deleted);
        }
        return notes;
      },
    };
  },
});

describe('linkService', () => {
  const notes = [
    { _id: 'n1', title: '项目计划', content: '正文' },
    {
      _id: 'n2',
      title: '周报',
      content: '推进 [[项目计划]]，节点见 [[项目计划#里程碑|里程碑]]。',
    },
    { _id: 'n3', title: '无关', content: '`[[项目计划]]`' },
    { _id: 'n4', title: 'Project Plan', content: '英文标题' },
    { _id: 'n5', title: '已删除', content: '[[项目计划]]', is_deleted: true },
  ];

  test('findNoteByTitle 精确优先，并支持大小写不敏感回退', () => {
    const realm = makeRealm(notes);
    expect(findNoteByTitle(realm, '项目计划')).toMatchObject({ _id: 'n1' });
    expect(findNoteByTitle(realm, 'project plan')).toMatchObject({ _id: 'n4' });
    expect(findNoteByTitle(realm, '不存在')).toBeNull();
    expect(findNoteByTitle(null, '项目计划')).toBeNull();
  });

  test('findNoteByTitle 在不支持 ==[c] 的 Realm 上安全降级', () => {
    const realm = makeRealm(notes, { supportCI: false });
    expect(findNoteByTitle(realm, 'project plan')).toBeNull();
    expect(findNoteByTitle(realm, '项目计划')).toMatchObject({ _id: 'n1' });
  });

  test('loadIncomingLinks 返回精确反链并排除自身、已删除与行内代码', () => {
    const realm = makeRealm(notes);
    const incoming = loadIncomingLinks(realm, '项目计划', { excludeId: 'n2' });
    expect(incoming).toHaveLength(0);
    const all = loadIncomingLinks(realm, '项目计划');
    expect(all.map(item => item.noteId)).toEqual(['n2']);
    expect(all[0].occurrences).toHaveLength(2);
    expect(all[0].context).toContain('推进 [[项目计划]]');
  });

  test('loadOutgoingLinks 解析别名、锚点并映射到已有笔记', () => {
    const realm = makeRealm(notes);
    const { links, unresolved } = loadOutgoingLinks(
      realm,
      '参见 [[项目计划#里程碑|查看]] 与 [[未知笔记]]。',
    );
    expect(links).toHaveLength(2);
    expect(links[0]).toMatchObject({
      target: '项目计划',
      heading: '里程碑',
      alias: '查看',
      display: '查看',
      note: { _id: 'n1', title: '项目计划' },
    });
    expect(links[1].note).toBeNull();
    expect(unresolved.map(item => item.target)).toEqual(['未知笔记']);
  });

  test('Realm 谓词不支持时安全返回空结果', () => {
    const realm = makeRealm(notes, { supportContentPrefix: false });
    expect(loadIncomingLinks(realm, '项目计划')).toEqual([]);
    expect(loadOutgoingLinks(null, '[[项目计划]]').links[0].note).toBeNull();
  });
});


describe('linkService 未链接提及与链接图谱', () => {
  const notes = [
    { _id: 'n1', title: '项目计划', content: '' },
    { _id: 'n2', title: '周报', content: '推进 [[项目计划]]。' },
    { _id: 'n3', title: '无关', content: '`[[项目计划]]`' },
  ];

  test('loadUnlinkedMentions 找出纯文本提及并排除自身', () => {
    const realm = makeRealm(notes);
    const mentions = loadUnlinkedMentions(realm, '项目计划', { excludeId: 'n1' });
    // notes 中 n2 已经用 [[项目计划]] 链接，n3 是行内代码，均不算未链接提及。
    expect(mentions).toEqual([]);
    const plain = makeRealm([
      { _id: 'n1', title: '项目计划', content: '' },
      { _id: 'n2', title: '周报', content: '本周推进项目计划落地。' },
    ]);
    const found = loadUnlinkedMentions(plain, '项目计划', { excludeId: 'n1' });
    expect(found).toHaveLength(1);
    expect(found[0].noteId).toBe('n2');
  });

  test('loadLinkGraph 构建节点/边/未解析与孤立统计', () => {
    const realm = makeRealm([
      { _id: 'n1', title: '项目计划', content: '[[周报]]' },
      { _id: 'n2', title: '周报', content: '参见 [[项目计划]] 与 [[未创建]]' },
      { _id: 'n3', title: '孤立', content: '无链接' },
    ]);
    const graph = loadLinkGraph(realm);
    expect(graph.stats.notes).toBe(3);
    expect(graph.stats.resolvedEdges).toBe(2);
    expect(graph.stats.unresolvedTargets).toBe(1);
    expect(graph.stats.orphans).toBe(1);
  });

  test('loadLinkGraph 对空/异常 Realm 返回空图谱', () => {
    expect(loadLinkGraph(null).stats.notes).toBe(0);
    expect(loadLinkGraph({ objects: () => null }).stats.notes).toBe(0);
  });
});
