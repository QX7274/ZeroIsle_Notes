/**
 * searchLocalNotes：本地笔记搜索必须直接查 Realm，并按当前账号隔离。
 */
const mockRealmService = {
  getRealm: jest.fn(),
};

jest.mock('../../database/realmService', () => ({
  __esModule: true,
  default: mockRealmService,
}));

const { searchLocalNotes } = require('../searchApi');

class FakeResults {
  constructor(items) {
    this.items = items;
  }

  filtered(predicate, ...args) {
    if (predicate.includes('CONTAINS[c]')) {
      const query = String(args[0] || '').toLowerCase();
      return new FakeResults(
        this.items.filter(item =>
          String(item.title || '').toLowerCase().includes(query) ||
          String(item.content || '').toLowerCase().includes(query),
        ),
      );
    }
    // owner / is_deleted 谓词交给调用方 JS 复核，这里只验证查询链。
    return this;
  }

  sorted() {
    return this;
  }

  slice(start, end) {
    return this.items.slice(start, end);
  }
}

const notes = [
  { _id: 'note-a', id: 'note-a', title: '我的周会记录', content: 'mine', user_id: 'user-a', created_at: new Date('2026-11-25'), updated_at: new Date('2026-12-01') },
  { _id: 'note-b', id: 'note-b', title: '别人的周会记录', content: 'theirs', user_id: 'user-b', updated_at: new Date('2026-12-02') },
  { _id: 'note-legacy', title: '历史周会记录', content: 'legacy', user_id: null, updated_at: new Date('2026-12-03') },
  { _id: 'note-other', id: 'note-other', title: '购物清单', content: '牛奶', user_id: 'user-a', updated_at: new Date('2026-12-04') },
];

describe('searchApi.searchLocalNotes', () => {
  beforeEach(() => {
    mockRealmService.getRealm.mockReset();
    mockRealmService.getRealm.mockResolvedValue({
      objects: () => new FakeResults(notes),
    });
  });

  test('查询 Realm 并排除其他账号的笔记，保留无归属旧数据', async () => {
    const results = await searchLocalNotes('周会', { currentUserId: 'user-a' });

    expect(results.map(item => item._id)).toEqual(['note-a', 'note-legacy']);
    expect(results[0]).toMatchObject({
      _id: 'note-a',
      title: '我的周会记录',
      user_id: 'user-a',
      created_at: new Date('2026-11-25'),
      createdAt: new Date('2026-11-25'),
      updated_at: new Date('2026-12-01'),
      updatedAt: new Date('2026-12-01'),
    });
  });

  test('limit 限制物化条数', async () => {
    const results = await searchLocalNotes('周会', { currentUserId: 'user-a', limit: 1 });

    expect(results).toHaveLength(1);
    expect(results[0]._id).toBe('note-a');
  });

  test('没有匹配时返回空数组', async () => {
    await expect(searchLocalNotes('不存在', { currentUserId: 'user-a' })).resolves.toEqual([]);
  });

  test('未传 currentUserId 时兼容旧数据（不做账号过滤）', async () => {
    const results = await searchLocalNotes('周会', { currentUserId: null });

    expect(results.map(item => item._id)).toEqual(['note-a', 'note-b', 'note-legacy']);
  });
});

/**
 * SearchIndex 持久化索引路径：过滤走索引表、Top-K 排序、按主键回表并带 searchText。
 */
class FakeCollection {
  constructor(items) {
    this.items = items;
  }
  get length() {
    return this.items.length;
  }
  get 0() {
    return this.items[0];
  }
  [Symbol.iterator]() {
    return this.items[Symbol.iterator]();
  }
  filtered(predicate, ...args) {
    if (predicate.includes('entity_type ==')) {
      return new FakeCollection(
        this.items.filter(item => item.entity_type === args[0] && !item.is_deleted),
      );
    }
    if (predicate.includes('CONTAINS[c]')) {
      const query = String(args[0] || '').toLowerCase();
      return new FakeCollection(
        this.items.filter(item => {
          if (predicate.includes('ANY keywords') || predicate.includes('ANY tags')) {
            return (
              String(item.title || '').toLowerCase().includes(query) ||
              String(item.content || '').toLowerCase().includes(query) ||
              (item.keywords || []).some(word => String(word).toLowerCase().includes(query)) ||
              (item.tags || []).some(tag => String(tag).toLowerCase().includes(query))
            );
          }
          return (
            String(item.title || '').toLowerCase().includes(query) ||
            String(item.content || '').toLowerCase().includes(query)
          );
        }),
      );
    }
    if (predicate.includes('user_id == nil')) {
      const owner = String(args[0]);
      const fallback = String(args[1] || 'local_user');
      return new FakeCollection(
        this.items.filter(item => {
          const uid = item.user_id == null ? '' : String(item.user_id);
          return !uid || uid === owner || uid === fallback;
        }),
      );
    }
    if (predicate.includes('is_deleted == false')) {
      return new FakeCollection(this.items.filter(item => item.is_deleted !== true));
    }
    return this;
  }
  sorted(field, descending) {
    const sorted = [...this.items].sort((a, b) => {
      const av = a[field] instanceof Date ? a[field].getTime() : new Date(a[field]).getTime();
      const bv = b[field] instanceof Date ? b[field].getTime() : new Date(b[field]).getTime();
      return descending ? bv - av : av - bv;
    });
    return new FakeCollection(sorted);
  }
  slice(start, end) {
    return new FakeCollection(this.items.slice(start, end));
  }
  map(fn) {
    return this.items.map(fn);
  }
}

const createIndexRealm = ({ notes, indexRows }) => {
  const noteMap = new Map(notes.map(note => [String(note._id), note]));
  const calls = [];
  return {
    calls,
    objects(name) {
      calls.push(name);
      if (name === 'SearchIndex') {
        return new FakeCollection(indexRows);
      }
      if (name === 'Note') {
        return new FakeCollection(notes);
      }
      return new FakeCollection([]);
    },
    objectForPrimaryKey(name, id) {
      if (name !== 'Note') {
        return null;
      }
      return noteMap.get(String(id)) || null;
    },
  };
};

describe('searchApi.searchLocalNotes SearchIndex 持久化索引路径', () => {
  const indexNotes = [
    { _id: 'idx-a', id: 'idx-a', title: '扫描笔记', content: '', user_id: 'user-a', created_at: new Date('2026-12-01'), updated_at: new Date('2026-12-01') },
    { _id: 'idx-b', id: 'idx-b', title: '他人笔记', content: '', user_id: 'user-b', updated_at: new Date('2026-12-05') },
    { _id: 'idx-legacy', title: '历史笔记', content: '', user_id: null, updated_at: new Date('2026-11-20') },
    { _id: 'idx-deleted', title: '已删笔记', content: '', user_id: 'user-a', is_deleted: true, updated_at: new Date('2026-12-06') },
    { _id: 'idx-a2', title: '最新笔记', content: '普通正文', user_id: 'user-a', updated_at: new Date('2026-12-04') },
  ];
  const indexRows = [
    { _id: 'row1', entity_id: 'idx-a', entity_type: 'note', user_id: 'user-a', title: '扫描笔记', content: '正文\n手写识别关键词\nPDF 批注', keywords: [], tags: [], is_deleted: false, updated_at: new Date('2026-12-01') },
    { _id: 'row2', entity_id: 'idx-b', entity_type: 'note', user_id: 'user-b', title: '他人笔记', content: '手写识别关键词', keywords: [], tags: [], is_deleted: false, updated_at: new Date('2026-12-05') },
    { _id: 'row3', entity_id: 'idx-legacy', entity_type: 'note', user_id: 'local_user', title: '历史笔记', content: '手写识别关键词', keywords: [], tags: [], is_deleted: false, updated_at: new Date('2026-11-20') },
    { _id: 'row4', entity_id: 'idx-deleted', entity_type: 'note', user_id: 'user-a', title: '已删笔记', content: '手写识别关键词', keywords: [], tags: [], is_deleted: true, updated_at: new Date('2026-12-06') },
    { _id: 'row5', entity_id: 'idx-a2', entity_type: 'note', user_id: 'user-a', title: '最新笔记', content: '普通正文', keywords: [], tags: [], is_deleted: false, updated_at: new Date('2026-12-04') },
  ];

  test('命中索引派生文本、按账号隔离、跳过已删并回表携带 searchText', async () => {
    const realm = createIndexRealm({ notes: indexNotes, indexRows });
    mockRealmService.getRealm.mockResolvedValue(realm);

    const results = await searchLocalNotes('手写识别', { currentUserId: 'user-a' });

    expect(results.map(item => item._id)).toEqual(['idx-a', 'idx-legacy']);
    expect(results[0]).toMatchObject({
      title: '扫描笔记',
      content: '',
      searchText: expect.stringContaining('手写识别关键词'),
      updated_at: new Date('2026-12-01'),
    });
    // 走持久化索引时不再对 Note 集合做 CONTAINS 扫描
    expect(realm.calls).toEqual(['SearchIndex']);
  });

  test('按索引 updated_at 倒序返回 Top-K 并限制条数', async () => {
    const realm = createIndexRealm({ notes: indexNotes, indexRows });
    mockRealmService.getRealm.mockResolvedValue(realm);

    const results = await searchLocalNotes('', { currentUserId: 'user-a', limit: 1 });
    expect(results.map(item => item._id)).toEqual(['idx-a2']);
  });

  test('索引为空时回退 Note 子串扫描', async () => {
    const realm = createIndexRealm({ notes: indexNotes, indexRows: [] });
    mockRealmService.getRealm.mockResolvedValue(realm);

    const results = await searchLocalNotes('普通正文', { currentUserId: 'user-a' });
    expect(results.map(item => item._id)).toEqual(['idx-a2']);
    expect(realm.calls).toEqual(['SearchIndex', 'Note']);
  });
});
