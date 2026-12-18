/**
 * 首页笔记视图过滤（收藏 / 归档）纯函数契约。
 */
import {
  NOTE_LIST_FILTERS,
  NOTE_SMART_VIEWS,
  applyNoteFlagToList,
  applyPinnedFirst,
  areAllBatchFlagsSet,
  batchFlagLabel,
  filterNotesByCategory,
  filterNotesForView,
  filterNotesBySmartView,
  filterNotesByTag,
  matchesNoteListFilter,
  matchesSmartView,
  noteListFilterToQueryOptions,
  resolveBatchFlagTarget,
  splitBatchFlagResults,
  startOfWeek,
} from '../noteListFilter';

const notes = [
  { id: 'n1', title: '普通笔记' },
  { id: 'n2', title: '收藏笔记', is_favorite: true },
  { id: 'n3', title: '归档笔记', is_archived: true },
  { id: 'n4', title: '收藏且归档', is_favorite: true, is_archived: true },
];

describe('noteListFilter', () => {
  test('提供全部/收藏/归档/未同步四个视图', () => {
    expect(NOTE_LIST_FILTERS.map(item => item.id)).toEqual([
      'all',
      'favorite',
      'archived',
      'unsynced',
    ]);
  });

  test('「全部」不包含归档笔记', () => {
    expect(filterNotesForView(notes, 'all').map(note => note.id)).toEqual([
      'n1',
      'n2',
    ]);
  });

  test('「收藏」只包含未归档的收藏笔记', () => {
    expect(filterNotesForView(notes, 'favorite').map(note => note.id)).toEqual([
      'n2',
    ]);
  });

  test('「归档」只包含已归档笔记（含已收藏）', () => {
    expect(filterNotesForView(notes, 'archived').map(note => note.id)).toEqual([
      'n3',
      'n4',
    ]);
  });

  test('NA-HOME-11：「未同步」只包含未归档且 is_synced 非 true 的笔记', () => {
    const mixed = [
      { id: 's1', is_synced: false },
      { id: 's2', is_synced: true },
      { id: 's3' },
      { id: 's4', is_synced: false, is_archived: true },
    ];
    expect(filterNotesForView(mixed, 'unsynced').map(note => note.id)).toEqual([
      's1',
      's3',
    ]);
    expect(noteListFilterToQueryOptions('unsynced')).toEqual({
      is_archived: false,
      is_synced: false,
    });
  });

  test('NA-HOME-11：标签筛选按标签名精确匹配并可清空', () => {
    const tagged = [
      { id: 't1', tags: ['工作', '重要'] },
      { id: 't2', tags: ['生活'] },
      { id: 't3', tags: [] },
      { id: 't4', __placeholder: true },
    ];
    expect(filterNotesByTag(tagged, '工作').map(note => note.id)).toEqual(['t1']);
    expect(filterNotesByTag(tagged, ' 生活 ').map(note => note.id)).toEqual(['t2']);
    expect(filterNotesByTag(tagged, null)).toHaveLength(4);
    expect(filterNotesByTag(tagged, 'missing')).toEqual([]);
    expect(filterNotesByTag(null, '工作')).toEqual([]);
  });

  test('空值、占位项与非数组输入安全返回', () => {
    expect(matchesNoteListFilter(null, 'all')).toBe(false);
    expect(matchesNoteListFilter({ __placeholder: true }, 'all')).toBe(false);
    expect(filterNotesForView(null, 'favorite')).toEqual([]);
  });

  test('NA-ORG-06：分类筛选只在传入 categoryId 时生效', () => {
    const categorized = [
      { id: 'c1', category_id: 'cat-1' },
      { id: 'c2', category_id: 'cat-2' },
      { id: 'c3', category_id: null },
      { id: 'c4', __placeholder: true },
    ];

    expect(filterNotesByCategory(categorized, 'cat-1').map(note => note.id)).toEqual([
      'c1',
    ]);
    expect(filterNotesByCategory(categorized, null)).toHaveLength(4);
    expect(filterNotesByCategory(categorized, 'missing')).toEqual([]);
    expect(filterNotesByCategory(null, 'cat-1')).toEqual([]);
  });

  test('视图映射为 Realm summary 查询参数', () => {
    expect(noteListFilterToQueryOptions('all')).toEqual({ is_archived: false });
    expect(noteListFilterToQueryOptions('favorite')).toEqual({
      is_archived: false,
      is_favorite: true,
    });
    expect(noteListFilterToQueryOptions('archived')).toEqual({
      is_archived: true,
    });
    expect(noteListFilterToQueryOptions('unknown')).toEqual({
      is_archived: false,
    });
  });

  test('NA-ORG-12：本周视图从周一零点起算，排除上周与归档笔记', () => {
    // 固定「现在」为 2026-12-10（周四）中午，本周起点为 2026-12-07 00:00。
    const now = new Date(2026, 11, 10, 12, 0, 0);
    expect(startOfWeek(now)).toEqual(new Date(2026, 11, 7, 0, 0, 0));

    const recent = [
      { id: 'w1', created_at: new Date(2026, 11, 7, 0, 0, 0) },
      { id: 'w2', created_at: new Date(2026, 11, 9, 18, 30, 0) },
      { id: 'w3', created_at: new Date(2026, 11, 6, 23, 59, 59) },
      { id: 'w4', created_at: new Date(2026, 11, 9, 8, 0, 0), is_archived: true },
      // 没有 created_at 时回退 updated_at，避免下行数据缺字段时整条消失。
      { id: 'w5', updated_at: new Date(2026, 11, 8, 10, 0, 0) },
      { id: 'w6', __placeholder: true },
    ];

    expect(
      filterNotesBySmartView(recent, 'week', now).map(note => note.id),
    ).toEqual(['w1', 'w2', 'w5']);
    expect(matchesSmartView(recent[2], 'week', now)).toBe(false);
    expect(filterNotesBySmartView(recent, null, now)).toHaveLength(6);
    expect(filterNotesBySmartView(null, 'week', now)).toEqual([]);
  });

  test('NA-ORG-12：未分类视图识别空值、空串与分类对象', () => {
    const items = [
      { id: 'u1', category_id: null },
      { id: 'u2', category_id: '' },
      { id: 'u3', category: { id: 'cat-1', name: '工作' } },
      { id: 'u4', category_id: 'cat-2' },
      { id: 'u5' },
      { id: 'u6', category_id: null, is_archived: true },
    ];

    expect(
      filterNotesBySmartView(items, 'uncategorized').map(note => note.id),
    ).toEqual(['u1', 'u2', 'u5']);
  });

  test('NA-ORG-12：待整理视图要求既无分类也无标签', () => {
    const items = [
      { id: 'i1', title: '空笔记' },
      { id: 'i2', title: '有标签', tags: ['工作'] },
      { id: 'i3', title: '有分类', category_id: 'cat-1' },
      { id: 'i4', title: '空标签数组', tags: [] },
      { id: 'i5', title: '对象标签', tags: [{ name: '生活' }] },
      { id: 'i6', title: '归档', is_archived: true },
    ];

    expect(
      filterNotesBySmartView(items, 'inbox').map(note => note.id),
    ).toEqual(['i1', 'i4']);
    expect(NOTE_SMART_VIEWS.map(view => view.id)).toEqual([
      'week',
      'uncategorized',
      'inbox',
    ]);
  });

  test('收藏后仍留在「全部」视图，并出现星标状态', () => {
    const next = applyNoteFlagToList(notes, 'n1', 'is_favorite', true, 'all');
    const target = next.find(note => note.id === 'n1');
    expect(target.is_favorite).toBe(true);
    expect(next.map(note => note.id)).toEqual(['n1', 'n2']);
  });

  test('在「收藏」视图取消收藏后立即移除', () => {
    const next = applyNoteFlagToList(
      filterNotesForView(notes, 'favorite'),
      'n2',
      'is_favorite',
      false,
      'favorite',
    );
    expect(next).toEqual([]);
  });

  test('在「全部」视图归档后立即移除，在「归档」视图取消归档后移除', () => {
    const afterArchive = applyNoteFlagToList(
      filterNotesForView(notes, 'all'),
      'n1',
      'is_archived',
      true,
      'all',
    );
    expect(afterArchive.map(note => note.id)).toEqual(['n2']);

    const afterUnarchive = applyNoteFlagToList(
      filterNotesForView(notes, 'archived'),
      'n3',
      'is_archived',
      false,
      'archived',
    );
    expect(afterUnarchive.map(note => note.id)).toEqual(['n4']);
  });

  test('兼容 _id 标识且不修改原数组', () => {
    const original = [{ _id: 'a1', title: '甲' }];
    const next = applyNoteFlagToList(original, 'a1', 'is_favorite', true, 'all');
    expect(next[0].is_favorite).toBe(true);
    expect(original[0].is_favorite).toBeUndefined();
  });

  describe('NA-HOME-14 置顶优先排序', () => {
    test('置顶笔记浮到最前，其余保持原顺序', () => {
      const list = [
        { id: 'a' },
        { id: 'b', is_pinned: true },
        { id: 'c' },
        { id: 'd', is_pinned: true },
      ];
      expect(applyPinnedFirst(list).map(note => note.id)).toEqual([
        'b',
        'd',
        'a',
        'c',
      ]);
    });

    test('空值与非数组输入安全返回空数组，不修改原数组', () => {
      expect(applyPinnedFirst(null)).toEqual([]);
      const original = [{ id: 'a' }];
      applyPinnedFirst(original);
      expect(original).toEqual([{ id: 'a' }]);
    });
  });

  describe('NA-HOME-12 批量收藏/归档双向语义', () => {
    test('选中项全部已收藏时目标值为取消收藏', () => {
      const mixed = [
        { id: 'f1', is_favorite: true },
        { id: 'f2', is_favorite: true },
        { id: 'n1' },
      ];
      expect(resolveBatchFlagTarget(mixed, ['f1', 'f2'], 'is_favorite')).toBe(false);
      expect(areAllBatchFlagsSet(mixed, ['f1', 'f2'], 'is_favorite')).toBe(true);
    });

    test('只要有一项未收藏就统一置位，避免部分取消', () => {
      const mixed = [
        { id: 'f1', is_favorite: true },
        { id: 'n1' },
      ];
      expect(resolveBatchFlagTarget(mixed, ['f1', 'n1'], 'is_favorite')).toBe(true);
      expect(areAllBatchFlagsSet(mixed, ['f1', 'n1'], 'is_favorite')).toBe(false);
    });

    test('兼容 _id、空选择与未知 id 时按置位处理', () => {
      expect(
        resolveBatchFlagTarget([{ _id: 'a1', is_archived: true }], ['a1'], 'is_archived'),
      ).toBe(false);
      expect(resolveBatchFlagTarget([], [], 'is_favorite')).toBe(true);
      expect(resolveBatchFlagTarget([], ['missing'], 'is_favorite')).toBe(true);
    });

    test('只把成功的 id 应用到列表，失败项保持原值', () => {
      const { succeeded, failed } = splitBatchFlagResults(
        ['ok-1', 'bad-2', 'ok-3'],
        [
          { meta: { requestStatus: 'fulfilled' } },
          { meta: { requestStatus: 'rejected' }, error: { message: '失败' } },
          { meta: { requestStatus: 'fulfilled' } },
        ],
      );

      expect(succeeded).toEqual(['ok-1', 'ok-3']);
      expect(failed).toEqual(['bad-2']);

      const list = [{ id: 'ok-1' }, { id: 'bad-2' }, { id: 'ok-3' }];
      const next = succeeded.reduce(
        (acc, id) => applyNoteFlagToList(acc, id, 'is_favorite', true, 'all'),
        list,
      );
      expect(next.find(note => note.id === 'ok-1').is_favorite).toBe(true);
      expect(next.find(note => note.id === 'bad-2').is_favorite).toBeUndefined();
    });

    test('缺失结果按失败处理，不伪造成功', () => {
      expect(splitBatchFlagResults(['a', 'b'], [null])).toEqual({
        succeeded: [],
        failed: ['a', 'b'],
      });
    });

    test('提示文案区分置位与取消', () => {
      expect(batchFlagLabel('is_favorite', true)).toBe('收藏');
      expect(batchFlagLabel('is_favorite', false)).toBe('取消收藏');
      expect(batchFlagLabel('is_archived', true)).toBe('归档');
      expect(batchFlagLabel('is_archived', false)).toBe('取消归档');
      expect(batchFlagLabel('is_pinned', true)).toBe('置顶');
      expect(batchFlagLabel('is_pinned', false)).toBe('取消置顶');
    });
  });
});
