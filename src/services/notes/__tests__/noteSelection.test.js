/**
 * 首页多选批量操作纯函数契约。
 */
const {
  getNoteIdentity,
  toggleSelectedId,
  collectSelectableIds,
  selectAllIds,
  selectRangeIds,
  pruneSelectedIds,
  listSelectedIds,
} = require('../noteSelection');

describe('noteSelection', () => {
  test('id 归一化：_id 优先、占位项与空 id 不可选', () => {
    expect(getNoteIdentity({ _id: 'a1' })).toBe('a1');
    expect(getNoteIdentity({ id: 2 })).toBe('2');
    expect(getNoteIdentity({ __placeholder: true, id: 'p1' })).toBeNull();
    expect(getNoteIdentity({})).toBeNull();
    expect(getNoteIdentity(null)).toBeNull();
  });

  test('切换选择返回新 Set，不修改原选择集', () => {
    const original = new Set(['a']);
    const added = toggleSelectedId(original, 'b');
    expect(listSelectedIds(added)).toEqual(['a', 'b']);
    expect(listSelectedIds(original)).toEqual(['a']);

    const removed = toggleSelectedId(added, 'a');
    expect(listSelectedIds(removed)).toEqual(['b']);
  });

  test('全选只收集当前列表中可选的笔记', () => {
    const ids = selectAllIds([
      { _id: 'a' },
      { id: 'b' },
      { id: '' },
      { __placeholder: true, id: 'placeholder-1' },
      null,
    ]);
    expect(listSelectedIds(ids).sort()).toEqual(['a', 'b']);
  });

  test('数据源变化后剔除已不可见的选择', () => {
    const selected = new Set(['a', 'b', 'c']);
    const next = pruneSelectedIds(selected, [{ _id: 'b' }, { id: 'a' }]);
    expect(listSelectedIds(next).sort()).toEqual(['a', 'b']);
    expect(listSelectedIds(selected).sort()).toEqual(['a', 'b', 'c']);
  });

  test('collectSelectableIds 与 selectAllIds 等价', () => {
    const notes = [{ _id: 'a' }, { id: 'b' }];
    expect(listSelectedIds(collectSelectableIds(notes))).toEqual(
      listSelectedIds(selectAllIds(notes)),
    );
  });

  test('NA-HOME-13：首尾连选按列表顺序包含两端，反向同样有效', () => {
    const notes = [
      { _id: 'a' },
      { _id: 'b' },
      { _id: 'c' },
      { _id: 'd' },
    ];
    expect(listSelectedIds(selectRangeIds(notes, 'b', 'd'))).toEqual([
      'b',
      'c',
      'd',
    ]);
    expect(listSelectedIds(selectRangeIds(notes, 'd', 'b'))).toEqual([
      'b',
      'c',
      'd',
    ]);
    expect(listSelectedIds(selectRangeIds(notes, 'a', 'a'))).toEqual(['a']);
    // 不在当前列表（如未加载页）时不伪造区间。
    expect(selectRangeIds(notes, 'missing', 'b').size).toBe(0);
    expect(selectRangeIds(null, 'a', 'b').size).toBe(0);
  });
});
