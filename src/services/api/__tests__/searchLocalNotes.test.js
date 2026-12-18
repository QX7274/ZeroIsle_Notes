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
