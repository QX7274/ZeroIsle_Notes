/**
 * 收藏 / 归档集成契约（首页视图 + 长按操作面板 + 本地查询口径）。
 *
 * HomeScreen 渲染成本高（大量原生模块），这里与既有 summaryListContract 一致，
 * 用源码契约锁定关键接线，纯逻辑本体在 noteListFilter.test.js 中行为覆盖：
 * 1. 首页提供「全部 / 收藏 / 归档」视图，并作为查询过滤参数下推到本地 summary；
 * 2. 长按打开 NoteActionsSheet，收藏/归档通过统一 updateNote 写入；
 * 3. 归档笔记不出现在通用列表 NoteListScreen。
 */
const fs = require('fs');
const path = require('path');

const read = relativePath =>
  fs.readFileSync(path.resolve(__dirname, relativePath), 'utf8');

describe('收藏 / 归档集成契约', () => {
  const home = read('../HomeScreen.js');

  test('首页渲染全部/收藏/归档三个视图并暴露状态', () => {
    expect(home).toContain('NOTE_LIST_FILTERS');
    expect(home).toContain('testID={`state.home.listFilter.${listFilter}`}');
    expect(home).toContain('testID={`filter.home.${filter.id}`}');
    expect(home).toContain('accessibilityLabel={`查看${filter.label}笔记`}');
  });

  test('列表刷新与分页都带上当前视图的查询过滤', () => {
    expect(home).toContain('noteListFilterToQueryOptions as listFilterToQueryOptions');
    expect(home).toMatch(
      /loadNotesListPayload\(\s*sortOptionRef\.current,\s*listFilterRef\.current,/,
    );
    expect(home).toContain('...listFilterToQueryOptions(listFilterRef.current)');
    // 全量回退路径同样按视图裁剪（getAllNotes 会带回归档笔记）
    expect(home).toContain('filterNotesForView(response.data, filter)');
    // 切换视图后从第一页重新加载
    expect(home).toContain('listCursorRef.current = 0');
  });

  test('NA-ORG-06：分类筛选下推到查询并支持清除', () => {
    expect(home).toContain('categoryFilterRef.current');
    expect(home).toContain('filterNotesByCategory');
    expect(home).toContain('testID="filter.home.category"');
    expect(home).toContain('clearCategoryFilter');
  });

  test('Redux 合并结果按当前视图过滤，收藏星标可见', () => {
    expect(home).toContain('filterNotesForView(allNotes, listFilter)');
    expect(home).toContain('state.noteItem.favorite.');
    expect(home).toContain('is_favorite');
  });

  test('长按打开操作面板，收藏/归档走 updateNote 单一写路径', () => {
    expect(home).toContain("import NoteActionsSheet from '../../components/note/NoteActionsSheet'");
    expect(home).toContain('setActionNote(item)');
    expect(home).toContain('onToggleFavorite={handleToggleFavorite}');
    expect(home).toContain('onToggleArchive={handleToggleArchive}');
    expect(home).toContain("handleToggleNoteFlag(note, 'is_favorite')");
    expect(home).toContain("handleToggleNoteFlag(note, 'is_archived')");
    expect(home).toContain('{ [field]: nextValue }');
    expect(home).toContain('applyNoteFlagToList(');
  });

  test('收藏/归档空态给出明确提示', () => {
    expect(home).toContain('state.home.emptyFilter.favorite');
    expect(home).toContain('state.home.emptyFilter.archived');
  });

  test('通用笔记列表不再展示已归档笔记', () => {
    const noteList = read('../../note/NoteListScreen.js');
    expect(noteList).toContain('is_archived == false');
  });
});
