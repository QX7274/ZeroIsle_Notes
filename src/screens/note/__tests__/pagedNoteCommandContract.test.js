/**
 * 分页笔记的命令必须走 name-based dispatch。
 *
 * 历史上这里直接用 UIManager.dispatchViewManagerCommand(tag, '3'|'7'|'12')，
 * iOS 只按方法名查命令、Android 数字 8 还会被解释成 setCurrentTool，
 * 于是「退出前保存」「导入页面」这类关键链路在真机上静默失效。
 */
const fs = require('fs');
const path = require('path');

const screenSource = fs.readFileSync(
  path.join(__dirname, '..', 'SkiaPagedCanvasScreenNative.js'),
  'utf8'
);
const bridgeSource = fs.readFileSync(
  path.join(__dirname, '..', '..', '..', 'hooks', 'useNativeToolbarBridge.js'),
  'utf8'
);

describe('paged note command contract', () => {
  test('screen never dispatches numeric native command ids', () => {
    expect(screenSource).not.toContain('dispatchViewManagerCommand');
  });

  test('screen uses named bridge commands for save/import/page navigation', () => {
    expect(screenSource).toContain('toolbarPropsBase.exportNote(noteId)');
    expect(screenSource).toContain('toolbarPropsBase.importAnnotations(pagesData)');
    expect(screenSource).toContain('toolbarPropsBase.setPage(');
    expect(screenSource).toContain('toolbarPropsBase.insertRecognizedText(');
  });

  test('bridge exposes exportNote/insertRecognizedText', () => {
    expect(bridgeSource).toContain("dispatchCommand(nativeViewRef, viewType, 'exportNote'");
    expect(bridgeSource).toContain("dispatchCommand(nativeViewRef, viewType, 'insertText'");
    expect(bridgeSource).toContain('insertRecognizedText,');
  });
});
