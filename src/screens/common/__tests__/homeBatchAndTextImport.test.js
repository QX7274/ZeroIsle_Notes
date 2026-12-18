/**
 * 首页批量管理与文本导入接线契约。
 *
 * 1. 首页提供多选管理模式：卡片可切换选择、全选/清空、批量收藏/归档/删除；
 * 2. 批量写操作仍走 updateNote / deleteNote 统一路径，失败可提示；
 * 3. Markdown/TXT 导入优先解析正文创建文本笔记，失败才回退文件笔记；
 * 4. 文本/Markdown 笔记从首页统一进入 NoteEditor。
 */
const fs = require('fs');
const path = require('path');

const read = relativePath =>
  fs.readFileSync(path.resolve(__dirname, relativePath), 'utf8');

describe('首页批量管理接线', () => {
  const home = read('../HomeScreen.js');

  test('管理模式状态与入口齐备', () => {
    expect(home).toContain('const [selectionMode, setSelectionMode]');
    expect(home).toContain('const [selectedIds, setSelectedIds]');
    expect(home).toContain('testID={`state.home.selectionMode.${selectionMode ? \'true\' : \'false\'}`}');
    expect(home).toContain("'action.home.batchMode'");
    expect(home).toContain("'action.home.exitSelection'");
  });

  test('卡片支持选择态与全选/清空', () => {
    expect(home).toContain('toggleSelectedId');
    expect(home).toContain('selectAllIds');
    expect(home).toContain('pruneSelectedIds');
    expect(home).toContain('state.noteItem.selected.');
    expect(home).toContain('extraData={`${selectionMode ? \'select\' : \'view\'}');
    expect(home).toContain('testID="action.home.selectAll"');
    expect(home).toContain('testID="action.home.clearSelection"');
  });

  test('批量收藏/归档走 updateNote，批量删除走 deleteNote', () => {
    expect(home).toContain('testID="action.home.batchFavorite"');
    expect(home).toContain('testID="action.home.batchArchive"');
    expect(home).toContain('testID="action.home.batchDelete"');
    expect(home).toContain(
      'updateNote({ id, noteData: { [field]: targetValue } })',
    );
    expect(home).toContain('resolveBatchFlagTarget(notes, ids, field)');
    expect(home).toContain('splitBatchFlagResults(ids, results)');
    expect(home).toContain('dispatch(deleteNote(id))');
    expect(home).toContain('applyNoteFlagToList(');
    expect(home).toContain('确定删除选中的 ${ids.length} 条笔记吗');
  });

  test('切换视图退出多选，避免跨视图误操作', () => {
    expect(home).toContain('setSelectionMode(false);');
    expect(home).toContain('setSelectedIds(prev => (prev.size > 0 ? new Set() : prev));');
  });

  test('批量导出入口打包 ZIP 并提示失败项（NA-DATA-08）', () => {
    expect(home).toContain('testID="action.home.batchExport"');
    expect(home).toContain('exportNotesAsZip');
    expect(home).toContain('已选 ${selectedNotes.length} 条笔记');
    expect(home).toContain('部分导出失败');
  });
});

describe('首页加载失败态与文本笔记入口', () => {
  const home = read('../HomeScreen.js');

  test('加载失败保留已有列表，并提供整页重试与横幅重试', () => {
    // 失败不再 setNotes([]) 伪装成空列表；错误文案统一经 describeError（NA-UX-13）。
    expect(home).toContain(
      "setLoadError(describeError(error, { action: '加载笔记' }).message)",
    );
    expect(home).toContain('resolveHomeListState({');
    expect(home).toContain('testID="state.home.loadError"');
    expect(home).toContain('testID="state.home.loadError.banner"');
    expect(home).toContain('testID="action.home.retryLoad"');
    expect(home).toContain('testID="action.home.retryLoadBanner"');
    expect(home).toContain('handleRetryLoad');
  });

  test('创建空白文本笔记走统一写路径并打开 NoteEditor', () => {
    expect(home).toContain('createBlankTextNote()');
    expect(home).toContain('onCreateTextNote={createTextNote}');
    expect(home).toContain("navigation.navigate('NoteEditor', {");
  });
});

describe('创建内容弹窗的文本笔记入口', () => {
  const modal = read('../../../components/common/CreateContentModal.js');

  test('提供独立的文本笔记选项并回调首页创建器', () => {
    expect(modal).toContain('onCreateTextNote');
    expect(modal).toContain('testID="action.createContent.textNote"');
    expect(modal).toContain('文本笔记');
    expect(modal).toContain('onCreateTextNote();');
  });

  test('提供文件夹导入入口并回调首页（NA-DATA-12）', () => {
    expect(modal).toContain('onImportMarkdownFolder');
    expect(modal).toContain('testID="action.createContent.importMarkdownFolder"');
    expect(modal).toContain('导入文件夹(md/txt)');
    expect(modal).toContain('onImportMarkdownFolder();');
  });
});

describe('Markdown/TXT 导入正文', () => {
  const home = read('../HomeScreen.js');

  test('多选导入逐条解析正文，失败回退文件笔记并给出汇总', () => {
    expect(home).toContain('importTextFiles');
    expect(home).toContain('importTextFiles(textFiles)');
    expect(home).toContain('allowMultiSelection: true');
    expect(home).toContain('persistFileBackedNote');
    expect(home).toContain('${fallbackCount} 个文件未能读取正文');
    expect(home).toContain('已导入「${created[0].title}」');
    expect(home).toContain('部分文件导入失败');
  });

  test('文件夹递归导入走原生选择器并复用批量导入（NA-DATA-12）', () => {
    expect(home).toContain('pickTextFolder');
    expect(home).toContain('handleTextFilesImport(files)');
    expect(home).toContain('onImportMarkdownFolder={importMarkdownFolder}');
    expect(home).toContain("error.code !== 'CANCELED'");
    expect(home).toContain('已跳过 ${skipped} 个非文本、过大或无法读取的文件');
  });

  test('文本/Markdown 笔记统一进入 NoteEditor', () => {
    expect(home).toContain("itemType === 'text'");
    expect(home).toContain("itemType === 'markdown'");
    expect(home).toContain("navigation.navigate('NoteEditor', {");
  });

  test('卡片点击消费父级 onPress，而不是内部文件路由', () => {
    // 回归：NoteItem 曾忽略 onPress，内部 handleFilePress 导致选择模式失效、
    // 模板/导入 Markdown 被误判为文件笔记。这里锁定父级回调接线。
    expect(home).toMatch(
      /<TouchableOpacity\s+style={styles\.coverTouchable}\s+onPress={onPress}/,
    );
    expect(home).not.toContain('onPress={() => handleFilePress(item)}');
    expect(home).toContain('item.noteType || item.note_type || itemType');
  });
});

describe('编辑器撤销/重做接线', () => {
  const editor = read('../../note/NoteEditorScreen.js');

  test('正文由历史状态机托管，并有稳定的撤销/重做入口', () => {
    expect(editor).toContain('useEditHistory');
    expect(editor).toContain('testID="action.noteEditor.undo"');
    expect(editor).toContain('testID="action.noteEditor.redo"');
    expect(editor).toContain('state.noteEditor.undo.enabled.');
    expect(editor).toContain('state.noteEditor.redo.enabled.');
    expect(editor).toContain('accessibilityLabel="撤销"');
    expect(editor).toContain('accessibilityLabel="重做"');
  });

  test('加载与版本恢复重置历史，保存后规范化回写不产生撤销点', () => {
    expect(editor).toContain('resetContent(noteObject.content || \'\')');
    expect(editor).toContain('resetContent(restored.content)');
    expect(editor).toContain('replaceContent(processedContent)');
  });
});
