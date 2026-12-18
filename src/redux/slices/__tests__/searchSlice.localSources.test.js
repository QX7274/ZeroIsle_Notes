/**
 * 本地搜索数据源回归（NA-SEARCH-08/10）：
 * - 笔记必须直接查 Realm，不能用首页 Redux 里前 50 条；
 * - Realm 不可用时才回退 Redux，并按当前账号隔离；
 * - 提醒事项仍可命中。
 */
jest.mock('../../../services/api/searchApi', () => ({
  __esModule: true,
  default: {
    searchLocalNotes: jest.fn(),
  },
}));

const { localSearch } = require('../searchSlice');
const searchApi = require('../../../services/api/searchApi').default;

const runLocalSearch = (state, query) => {
  let dispatched;
  const dispatch = action => {
    dispatched = action;
    return action;
  };
  return localSearch({ query })(dispatch, () => state).then(() => dispatched);
};

describe('searchSlice 本地搜索数据源', () => {
  const notesState = {
    ids: ['note-1', 'note-2'],
    entities: {
      'note-1': { _id: 'note-1', id: 'note-1', title: '周会纪要', content: '讨论发布计划', user_id: 'user-a' },
      'note-2': { _id: 'note-2', id: 'note-2', title: '购物清单', content: '牛奶', user_id: 'user-a' },
    },
  };

  const baseState = {
    auth: { user: { id: 'user-a' } },
    notes: notesState,
    reminders: { reminders: [] },
  };

  beforeEach(() => {
    searchApi.searchLocalNotes.mockReset();
  });

  test('笔记直接查 Realm：Redux 前 50 条之外的笔记也能搜到', async () => {
    searchApi.searchLocalNotes.mockResolvedValue([
      { _id: 'note-99', id: 'note-99', title: '第 99 条周会笔记', content: '不在首页缓存里' },
    ]);

    const action = await runLocalSearch(baseState, '周会');

    expect(searchApi.searchLocalNotes).toHaveBeenCalledWith('周会', { currentUserId: 'user-a' });
    expect(action.type).toBe('search/localSearch/fulfilled');
    expect(action.payload.notesSource).toBe('realm');
    expect(action.payload.results).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ _id: 'note-99', sourceType: 'note' }),
      ]),
    );
  });

  test('Realm 不可用时回退 Redux entity adapter', async () => {
    searchApi.searchLocalNotes.mockRejectedValue(new Error('realm unavailable'));

    const action = await runLocalSearch(baseState, '周会');

    expect(action.type).toBe('search/localSearch/fulfilled');
    expect(action.payload.notesSource).toBe('redux');
    expect(action.payload.results).toHaveLength(1);
    expect(action.payload.results[0]).toMatchObject({
      _id: 'note-1',
      displayTitle: '周会纪要',
      sourceType: 'note',
    });
  });

  test('回退 Redux 时隔离其他账号的笔记', async () => {
    searchApi.searchLocalNotes.mockRejectedValue(new Error('realm unavailable'));
    const state = {
      ...baseState,
      notes: {
        ids: ['note-1', 'note-2'],
        entities: {
          'note-1': { _id: 'note-1', title: '我的周会', content: 'mine', user_id: 'user-a' },
          'note-2': { _id: 'note-2', title: '别人的周会', content: 'theirs', user_id: 'user-b' },
        },
      },
    };

    const action = await runLocalSearch(state, '周会');

    expect(action.payload.results).toHaveLength(1);
    expect(action.payload.results[0]._id).toBe('note-1');
  });

  test('无命中时不会误报其它类型的结果', async () => {
    searchApi.searchLocalNotes.mockResolvedValue([]);

    const action = await runLocalSearch(baseState, '不存在的关键词');

    expect(action.payload.results).toEqual([]);
    expect(action.payload.hasResults).toBe(false);
  });

  test('提醒事项仍可作为本地搜索数据源', async () => {
    searchApi.searchLocalNotes.mockResolvedValue([]);

    const action = await runLocalSearch({
      auth: { user: { id: 'user-a' } },
      notes: { ids: [], entities: {} },
      reminders: {
        reminders: [
          { id: 'r-1', title: '提交周报', reminder: '提交周报', dueDate: '2026-12-08' },
        ],
      },
    }, '周报');

    expect(action.payload.results).toHaveLength(1);
    expect(action.payload.results[0]).toMatchObject({ id: 'r-1', sourceType: 'reminder' });
  });
});
