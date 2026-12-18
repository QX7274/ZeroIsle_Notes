/**
 * AUD-A-005 ~ AUD-A-010 的静态契约回归。
 *
 * 这些修复共同指向「界面看起来成功、数据其实没落盘/没同步」：
 * - A-005 版本历史 / 对比 / 恢复；
 * - A-006 分页画布保存等待原生导出；
 * - A-007 PDF 保存等待导出完成与批注落库；
 * - A-008 Markdown 重试真正重新加载、隐藏未接线的假工具；
 * - A-009 书签两套存储统一；
 * - A-010 笔记标签上下行映射。
 *
 * 行为级覆盖在各自 service 的测试里（simpleDiff / noteTags / noteUplink /
 * notePull / syncService.noteReplay / offlineSyncService）；这里防止关键接线被回退。
 */
const fs = require('fs');
const path = require('path');

const read = relative => fs.readFileSync(path.resolve(__dirname, relative), 'utf8');

describe('A 域 P1 修复静态契约（AUD-A-005 ~ A-010）', () => {
  test('AUD-A-005：版本列表分页读取 current_page，并有本地历史回退', () => {
    const api = read('../../../services/api/noteVersionApi.js');
    expect(api).toContain('resp.current_page');

    const drawer = read('../components/VersionHistoryDrawer.js');
    expect(drawer).toContain('getNoteHistory');
    expect(drawer).toContain('versionKey');
    expect(drawer).toContain('· 本地');
  });

  test('AUD-A-005：保存前建版本，对比/恢复在远程失败时回退本地', () => {
    const editor = read('../NoteEditorScreen.js');
    expect(editor).toContain('createNoteVersion');
    expect(editor).toContain('buildUnifiedDiff');
    expect(editor).toContain('restoreNoteVersion');
  });

  test('NA-VER-05/07：保存前建服务端版本，版本恢复入队上行', () => {
    const editor = read('../NoteEditorScreen.js');
    expect(editor).toContain('createServerVersion');
    expect(editor).toContain('autoSave: Boolean(options.auto)');
    expect(editor).toContain('note.is_synced = true');

    const notesApi = read('../../../services/api/notesApi.js');
    const start = notesApi.indexOf('restoreNoteVersion: async');
    const restoreBlock = notesApi.slice(start, start + 1200);
    expect(restoreBlock).toContain('markNotePendingSync(id)');
  });

  test('AUD-A-006：分页画布保存等待导出完成，失败时抛错而非报成功', () => {
    const screen = read('../SkiaPagedCanvasScreenNative.js');
    expect(screen).toContain('exportWaitersRef');
    expect(screen).toContain('waitForExportCompletion');
    expect(screen).toContain('settleExportCompletion');
    expect(screen).toContain("await scheduleExportNote('manual-save'");
    expect(screen).toContain('导出未完成，笔迹尚未落盘');
  });

  test('AUD-A-007：PDF 保存等待 onExportComplete 且区分失败事件', () => {
    const viewer = read('../../viewers/PDFViewerNative.js');
    expect(viewer).toContain('pdfExportWaitersRef');
    expect(viewer).toContain('waitForPdfExportCompletion');
    expect(viewer).toContain('EXPORT_FAILED');
    expect(viewer).toContain('PDF 导出未完成');
  });

  test('AUD-A-008：Markdown 重试重新触发加载，且移除无实际页码的控件', () => {
    const viewer = read('../../viewers/MarkdownViewer.js');
    expect(viewer).toContain('reloadToken');
    expect(viewer).toMatch(/setReloadToken\(/);
    expect(viewer).not.toContain('PageControl');
  });

  test('AUD-A-008：Markdown 工具栏隐藏未接线的假工具', () => {
    const toolbar = read('../../../components/common/AllInOneToolbar.js');
    expect(toolbar).toMatch(/markdown:\s*\{[\s\S]{0,400}?drawing:\s*false/);
    expect(toolbar).toMatch(/markdown:\s*\{[\s\S]{0,400}?text:\s*false/);
    expect(toolbar).toMatch(/markdown:\s*\{[\s\S]{0,600}?image:\s*true/);
    expect(toolbar).toMatch(/markdown:\s*\{[\s\S]{0,600}?bookmarks:\s*true/);
  });

  test('AUD-A-009：书签服务统一委托 notes/bookmarkService 并迁移旧数据', () => {
    const service = read('../../../services/bookmarkService.js');
    expect(service).toContain("from './notes/bookmarkService'");
    expect(service).toContain('legacyKey');
    expect(service).toContain('migrateLegacyBookmarks');
    expect(service).toContain('pageNumber');
    expect(service).toContain('offsetY');
  });

  test('AUD-A-010：笔记上行解析标签 UUID，下行映射回名称', () => {
    const uplink = read('../../../services/notes/noteUplink.js');
    expect(uplink).toContain('resolveServerTagIds(note.tags)');
    expect(uplink).toContain('payload.tags');

    const pull = read('../../../services/notes/notePull.js');
    expect(pull).toContain('getServerTagNameMap');
    expect(pull).toContain('tagNameById');
  });
});
