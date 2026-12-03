/**
 * PDF 模式「套索选中笔迹的操作」契约测试。
 *
 * 背景：分页笔记与无限画布早已支持「套索选中 → 删除/复制/移动」，PDF 是最后
 * 没收口的一端 —— 套索能高亮却没有回传、也没有任何操作通道。本测试把四端实现
 * 钉成契约，任何一端缺失（命令表、事件、原生方法、JS 接线）都会立即失败。
 */

const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..', '..', '..');
const readSrc = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

const IOS_VIEW = 'ios/NativePDFView/NativePDFView.m';
const IOS_MANAGER = 'ios/NativePDFView/NativePDFViewManager.m';
const IOS_HEADER = 'ios/NativePDFView/NativePDFView.h';
const ANDROID_VIEW = 'android/app/src/main/java/com/zeroisle_notes/nativepdf/NativePDFView.java';
const ANDROID_MANAGER = 'android/app/src/main/java/com/zeroisle_notes/nativepdf/NativePDFViewManager.java';
const COMMAND_MAP = 'src/config/nativeCommandMap.js';
const VIEWER = 'src/screens/viewers/PDFViewerNative.js';

const SELECTION_COMMANDS = [
  'deleteSelectedStrokes',
  'duplicateSelectedStrokes',
  'moveSelectedStrokes',
  'clearStrokeSelection',
];

const sliceFrom = (src, marker, length) => {
  const at = src.indexOf(marker);
  if (at < 0) return '';
  return src.slice(at, at + length);
};

describe('PDF 套索选中笔迹的操作：JS 协议层', () => {
  const src = readSrc(COMMAND_MAP);

  it('PDF 段的别名表包含全部四条选中操作', () => {
    const at = src.indexOf('SURFACE_TYPES.PDF');
    expect(at).toBeGreaterThan(-1);
    const pdfSection = src.slice(at, at + 2200);
    for (const name of SELECTION_COMMANDS) {
      expect(pdfSection).toContain(name);
    }
  });

  it('四条命令都属于手写协议命令（协议名优先，别名只做兜底）', () => {
    for (const name of SELECTION_COMMANDS) {
      expect(src).toContain("'" + name + "'");
    }
  });
});

describe('PDF 套索选中笔迹的操作：iOS 原生命令通道', () => {
  const manager = readSrc(IOS_MANAGER);
  const header = readSrc(IOS_HEADER);
  const view = readSrc(IOS_VIEW);

  it('四个命令都有 RCT_EXPORT_METHOD（RN 只认 RCT_EXPORT_METHOD 生成的命令名）', () => {
    const missing = SELECTION_COMMANDS.filter((name) => !manager.includes(name));
    expect(missing).toEqual([]);
  });

  it('头文件声明了四个命令与 onStrokesSelected 事件', () => {
    for (const name of SELECTION_COMMANDS) {
      expect(header).toContain(name);
    }
    expect(header).toContain('onStrokesSelected');
  });

  it('manager 导出了 onStrokesSelected 事件属性', () => {
    expect(manager).toContain('RCT_EXPORT_VIEW_PROPERTY(onStrokesSelected, RCTDirectEventBlock)');
  });

  it('套索结束时必须回传选中集合（否则操作条永远是空的）', () => {
    const body = sliceFrom(view, '- (void)endSelectionAtPoint:', 2600);
    expect(body).toContain('emitStrokesSelected');
  });

  it('删除/复制/移动都按 id 匹配注释，并在改完后重绘', () => {
    const del = sliceFrom(view, '- (void)deleteSelectedStrokes:', 1600);
    expect(del).toContain('annotationsMatchingIds');
    expect(del).toContain('removeAnnotation');
    const dup = sliceFrom(view, '- (void)duplicateSelectedStrokes:', 1800);
    expect(dup).toContain('annotationsMatchingIds');
    const move = sliceFrom(view, '- (void)moveSelectedStrokes:', 1500);
    expect(move).toContain('annotationsMatchingIds');
  });

  it('笔迹 id 必须落在 contents 上，且导出/导入都复用它（否则选中态与笔迹对不上）', () => {
    expect(view).toContain('strokeIdentifierForAnnotation');
    const add = sliceFrom(view, '- (NSString *)addStrokeWithPoints:', 3200);
    expect(add).toContain('annotation.contents');
    const imp = sliceFrom(view, '- (void)importAnnotations:', 9000);
    expect(imp).toContain('contents');
  });

  it('每条笔迹都要进撤销栈（画一笔后删除并撤销，不能连刚画的也吃掉）', () => {
    const add = sliceFrom(view, '- (NSString *)addStrokeWithPoints:', 3200);
    expect(add).toContain('self.undoStack');
  });
});

describe('PDF 套索选中笔迹的操作：Android 命令通道', () => {
  const manager = readSrc(ANDROID_MANAGER);
  const view = readSrc(ANDROID_VIEW);

  it('getCommandsMap 登记了 17-20 四条选中命令', () => {
    for (const name of SELECTION_COMMANDS) {
      expect(manager).toContain('"' + name + '"');
    }
    expect(manager).toContain('.put("deleteSelectedStrokes", 17)');
    expect(manager).toContain('.put("moveSelectedStrokes", 19)');
    expect(manager).toContain('.put("clearStrokeSelection", 20)');
  });

  it('switch 里四个 case 都会调到 View 的方法', () => {
    expect(manager).toContain('case 17:');
    expect(manager).toContain('case 18:');
    expect(manager).toContain('case 19:');
    expect(manager).toContain('case 20:');
    expect(manager).toContain('root.deleteSelectedStrokes(');
    expect(manager).toContain('root.duplicateSelectedStrokes(');
    expect(manager).toContain('root.moveSelectedStrokes(');
    expect(manager).toContain('root.clearStrokeSelection()');
  });

  it('导出了 onStrokesSelected 事件（Android 走 getExportedCustomDirectEventTypeConstants）', () => {
    expect(manager).toContain('"onStrokesSelected"');
  });

  it('套索结束写入成员 selectedStrokeIds 并上报（不得再被局部变量遮蔽）', () => {
    const body = sliceFrom(view, 'private void endLassoSelection()', 2600);
    expect(body).toContain('notifyStrokesSelected');
    expect(body).not.toContain('List<String> selectedStrokeIds = new ArrayList<>();');
  });

  it('批量删除整批记成一条 REMOVE_BATCH（一次撤销必须整批回来）', () => {
    const body = sliceFrom(view, 'private void deleteStrokesByIds(', 2200);
    expect(body).toContain('REMOVE_BATCH');
    expect(body).toContain('pushHistoryAction');
  });

  it('复制整批记成一条 ADD_BATCH', () => {
    const body = sliceFrom(view, 'private void duplicateStrokesByIds(', 2000);
    expect(body).toContain('ADD_BATCH');
  });

  it('undo 不再硬编码「移除当前页最后一条」', () => {
    // 注意要取 DrawingOverlay 内的那个 undo：文件里外层 NativePDFView 还有一个同名转发方法
    const body = sliceFrom(view, 'public void undo() {\n            if (pdfCurrentPage < 0', 1200);
    expect(body).toContain('applyUndo');
    expect(body).not.toContain('strokes.remove(strokes.size() - 1)');
    expect(view).not.toContain('strokes.remove(strokes.size() - 1)');
  });

  it('canUndo/canRedo 看历史动作栈而不是笔迹数量', () => {
    const body = sliceFrom(view, 'public boolean canUndo()', 400);
    expect(body).toContain('undoStacks');
  });

  it('clear("selected") 不再是空实现', () => {
    const body = sliceFrom(view, 'public void clear(String clearType) {\n            if (pdfCurrentPage < 0 || pdfCurrentPage >= pageStrokes.size()) {\n                return;', 2400);
    expect(body).toContain('deleteStrokesByIds');
    expect(view).not.toContain('清除选中笔迹功能尚未实现');
  });
});

describe('PDF 套索选中笔迹的操作：JS 屏幕接线', () => {
  const src = readSrc(VIEWER);

  it('屏幕持有选中集合并在事件回来时更新', () => {
    expect(src).toContain('selectedStrokeIds');
    expect(src).toContain('onStrokesSelected={');
    expect(src).toContain('handleStrokesSelected');
  });

  it('把选中操作回传给原生（delete/duplicate/done 三路）', () => {
    expect(src).toContain('onSelectedStrokesAction');
    expect(src).toContain('onDeleteSelectedStrokes');
    expect(src).toContain('onDuplicateSelectedStrokes');
    expect(src).toContain('onClearStrokeSelection');
  });

  it('toolbarProps 里带上选中集合与操作回调', () => {
    const at = src.indexOf('mode: \'pdf\'');
    expect(at).toBeGreaterThan(-1);
    const section = src.slice(at, at + 1400);
    expect(section).toContain('selectedStrokeIds');
    expect(section).toContain('onSelectedStrokesAction');
  });
});

describe('PDF 导出回调：协议载荷是 JSON，不是文件路径', () => {
  const view = readSrc(IOS_VIEW);
  const manager = readSrc(IOS_MANAGER);
  const header = readSrc(IOS_HEADER);
  const bridge = readSrc('src/hooks/useNativeToolbarBridge.js');

  it('JS 侧 exportAnnotations 下发的是 JSON 字符串', () => {
    const at = bridge.indexOf('const exportAnnotations = useCallback(');
    expect(at).toBeGreaterThan(-1);
    const section = bridge.slice(at, at + 500);
    expect(section).toContain('JSON.stringify');
    expect(section).toContain("'exportAnnotations'");
  });

  it('Manager 的 case 7 走 exportAnnotations: 而不是 exportPDFToPath:', () => {
    const at = manager.indexOf('case 7:');
    expect(at).toBeGreaterThan(-1);
    const section = manager.slice(at, at + 700);
    expect(section).toContain('[view exportAnnotations:');
    // exportPDFToPath: 需要**真实文件路径**，把 JSON 载荷喂进去必然 writeToURL: 失败
    expect(section).not.toContain('exportPDFToPath:commandArgs[0]');
  });

  it('View 实现了协议形态导出，且无条件发回调（写盘失败也要回调）', () => {
    expect(header).toContain('- (void)exportAnnotations:(NSString *)payloadJson;');
    const at = view.indexOf('- (void)exportAnnotations:(NSString *)payloadJson');
    expect(at).toBeGreaterThan(-1);
    const body = view.slice(at, at + 1400);
    expect(body).toContain('[self emitExportCompleteWithOutputPath:');
    // 兜底：PDF 未加载时也必须回调，否则 JS 侧永远等不到结果
    expect(body).toContain('PDF 尚未加载');
  });
});


describe('PDF 重复下发 source 不得重载文档（注释会跟着丢）', () => {
  const view = readSrc(IOS_VIEW);
  const src = readSrc(VIEWER);

  it('原生按「已加载路径」短路，不再每次 init 新 PDFDocument', () => {
    expect(view).toContain('loadedPDFPath');
    const at = view.indexOf('- (void)loadPDFFromURL:(NSURL *)url');
    expect(at).toBeGreaterThan(-1);
    const body = view.slice(at, at + 900);
    expect(body).toContain('isEqualToString:self.loadedPDFPath');
    expect(body).toContain('return;');
  });

  it('加载成功时记录路径，供上面的短路判断使用', () => {
    const at = view.indexOf('self.pdfDocument = document;');
    expect(at).toBeGreaterThan(-1);
    const section = view.slice(at, at + 220);
    expect(section).toContain('self.loadedPDFPath = url.path;');
  });

  it('JS 侧 source 用 useMemo 保持引用稳定（内联对象会每次触发属性下发）', () => {
    expect(src).toContain('const pdfSource = useMemo(');
    expect(src).toContain('source={pdfSource}');
    expect(src).not.toContain('source={{\n              path:');
  });
});

