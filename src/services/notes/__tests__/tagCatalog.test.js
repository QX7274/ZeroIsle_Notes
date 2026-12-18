/**
 * 本地标签目录（NA-ORG-01/02/07）纯逻辑契约。
 *
 * Realm.List 与 Array 不同：这里刻意用普通数组模拟，同时锁定「必须 Array.from」
 * 的迁移口径——若实现回退到 Array.isArray，计数会全部变成 0。
 */
const { buildTagCatalog, normalizeTagName } = require('../tagCatalog');

const createRealm = ({ notes = [], tags = [] } = {}) => ({
  objects: jest.fn(schema => {
    const rows = schema === 'Note' ? notes : tags;
    return { filtered: jest.fn(() => rows) };
  }),
});

describe('tagCatalog', () => {
  test('按笔记统计标签数量，同名标签只计一次/条', () => {
    const realm = createRealm({
      notes: [
        { tags: ['工作', '灵感'] },
        { tags: ['工作'] },
        { tags: ['工作', '工作'] },
      ],
    });

    const catalog = buildTagCatalog(realm, 'user-1');
    const byName = Object.fromEntries(catalog.map(tag => [tag.name, tag.count]));

    expect(byName).toEqual({ 工作: 3, 灵感: 1 });
    expect(catalog.map(tag => tag.name)).toEqual(['工作', '灵感'].sort((a, b) => a.localeCompare(b, 'zh-CN')));
  });

  test('合并 Tag 表记录的颜色与受管标记（含尚未使用的标签）', () => {
    const realm = createRealm({
      notes: [{ tags: ['工作'] }],
      tags: [{ _id: 'tag-1', name: '工作', color: '#4CAF50', is_synced: true }],
    });

    const catalog = buildTagCatalog(realm, 'user-1');
    const work = catalog.find(tag => tag.name === '工作');

    expect(work).toMatchObject({
      id: 'tag-1',
      color: '#4CAF50',
      count: 1,
      managed: true,
      isSynced: true,
    });
  });

  test('空标签、非字符串与空目录安全处理', () => {
    const realm = createRealm({
      notes: [{ tags: ['', null, '  ', '  生活 '] }],
    });

    expect(buildTagCatalog(realm, 'u').map(tag => tag.name)).toEqual(['生活']);
    expect(buildTagCatalog(createRealm(), 'u')).toEqual([]);
    expect(normalizeTagName(null)).toBe('');
  });

  test('NA-ORG-11：按父子关系排序并返回 depth/parentName', () => {
    const realm = createRealm({
      notes: [{ tags: ['周报', '项目', '设计', '日报'] }],
      tags: [
        { _id: 'p-1', name: '项目', color: '#111111' },
        { _id: 'c-1', name: '周报', color: '#222222', parent_id: 'p-1' },
        { _id: 'c-2', name: '日报', color: '#333333', parent_id: 'p-1' },
        { _id: 'r-1', name: '设计', color: '#444444' },
      ],
    });

    const catalog = buildTagCatalog(realm, 'user-1');
    const byName = Object.fromEntries(catalog.map(tag => [tag.name, tag]));

    expect(byName['项目']).toMatchObject({ depth: 0, parentId: null, parentName: null });
    expect(byName['周报']).toMatchObject({
      depth: 1,
      parentId: 'p-1',
      parentName: '项目',
    });
    expect(byName['日报'].depth).toBe(1);
    expect(byName['设计'].depth).toBe(0);
    // 父标签必须排在子标签之前，删除父标签时列表不会出现「先子后父」。
    expect(catalog.findIndex(tag => tag.name === '项目')).toBeLessThan(
      catalog.findIndex(tag => tag.name === '周报'),
    );
  });

  test('NA-ORG-11：悬空父 id 与自引用父标签回退为顶级', () => {
    const realm = createRealm({
      notes: [{ tags: ['孤儿', '自环'] }],
      tags: [
        { _id: 'orphan', name: '孤儿', parent_id: 'missing-parent' },
        { _id: 'self', name: '自环', parent_id: 'self' },
      ],
    });

    const catalog = buildTagCatalog(realm, 'user-1');
    const byName = Object.fromEntries(catalog.map(tag => [tag.name, tag]));

    expect(byName['孤儿']).toMatchObject({ depth: 0, parentId: null, parentName: null });
    expect(byName['自环']).toMatchObject({ depth: 0, parentName: null });
    expect(catalog.map(tag => tag.name)).toEqual(['孤儿', '自环'].sort((a, b) => a.localeCompare(b, 'zh-CN')));
  });

  test('Tag 表读取异常时仍返回笔记标签', () => {
    const realm = {
      objects: jest.fn(schema => {
        if (schema === 'Note') {
          return { filtered: () => [{ tags: ['工作'] }] };
        }
        throw new Error('tag schema missing');
      }),
    };

    expect(buildTagCatalog(realm, 'u').map(tag => tag.name)).toEqual(['工作']);
  });
});
