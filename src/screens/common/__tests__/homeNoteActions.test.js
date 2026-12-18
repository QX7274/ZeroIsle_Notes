/**
 * 首页长按操作面板升级（NA-HOME-14/19）集成契约。
 *
 * HomeScreen 渲染成本高，这里沿用 homeFavoritesArchive 的源码契约口径：
 * 行为细节由 NoteActionsSheet / noteDuplicate / noteListFilter 的单测覆盖，
 * 本文件只锁定「面板入口 + 统一写路径 + 完整原文读取 + 置顶优先展示」的接线。
 */
const fs = require('fs');
const path = require('path');

const read = relativePath =>
  fs.readFileSync(path.resolve(__dirname, relativePath), 'utf8');

describe('首页长按操作面板升级契约', () => {
  const home = read('../HomeScreen.js');

  test('面板接线置顶、标签分类、创建副本', () => {
    expect(home).toContain(
      "import NoteOrganizationModal from '../../components/note/NoteOrganizationModal'",
    );
    expect(home).toContain(
      "import { duplicateTextNote } from '../../services/notes/noteDuplicate'",
    );
    expect(home).toContain('onTogglePin={handleTogglePin}');
    expect(home).toContain('onOrganize={handleOrganizeNote}');
    expect(home).toContain('onDuplicate={handleDuplicateNote}');
    expect(home).toContain('onShowInfo={handleShowNoteInfo}');
  });

  test('查看信息为只读展示，不触发写入', () => {
    expect(home).toContain("Alert.alert(\n      '笔记信息',");
    expect(home).toContain('handleShowNoteInfo = note =>');
    expect(home).toContain('仅本地');
    expect(home).toContain('已同步');
  });

  test('置顶沿用统一 updateNote 写路径与双向文案', () => {
    expect(home).toContain("handleToggleNoteFlag(note, 'is_pinned')");
    expect(home).toContain('const nextValue = note[field] !== true;');
    expect(home).toContain('batchFlagLabel(field, true)');
    expect(home).toContain('batchFlagLabel(field, false)');
  });

  test('标签分类与副本都按 id 读取 Realm 原文，不依赖列表摘要', () => {
    expect(home).toContain("realm.objectForPrimaryKey('Note', String(noteId))");
    expect(home).toContain('Array.from(fresh.tags || [])');
    expect(home).toContain('duplicateTextNote(source)');
    expect(home).toContain('笔记不存在或已被删除');
  });

  test('保存标签分类后关闭面板并刷新列表', () => {
    expect(home).toContain('setOrganizeNote(null)');
    expect(home).toContain("showToast.success('标签与分类已保存')");
    expect(home).toContain('loadNotesRef.current();');
  });

  test('已加载列表按置顶优先展示（分页与 JS 排序两条路径）', () => {
    expect(home).toContain('applyPinnedFirst(ordered)');
    expect(home).toContain('applyPinnedFirst(sortedNotes)');
  });

  test('文本笔记打印入口按类型显示并延迟加载正文（NA-DATA-11）', () => {
    expect(home).toContain(
      'isPrintableTextNote(actionNote) ? handlePrintNote : undefined',
    );
    expect(home).toContain(
      'const content = await resolveItemContent(note, notesApi.getById);',
    );
    expect(home).toContain('await printNote(note, content);');
  });
});
