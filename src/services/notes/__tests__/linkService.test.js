import {
  findNoteByTitle,
  loadIncomingLinks,
  loadOutgoingLinks,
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
