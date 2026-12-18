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

describe('paged canvas save-on-exit and error recovery', () => {
  test('back path awaits export-confirmed save instead of fixed 300ms', () => {
    const start = screenSource.indexOf('const handleGoBackWrapper');
    const end = screenSource.indexOf('const handleRetryLoad');
    expect(start).toBeGreaterThan(-1);
    expect(end).toBeGreaterThan(start);
    const backBlock = screenSource.slice(start, end);
    expect(backBlock).toContain('await handleSave();');
    expect(backBlock).not.toContain('exportNote');
    expect(backBlock).not.toContain('setTimeout');
    expect(backBlock).toContain('仍然退出');
  });

  test('error overlay exposes retry and back actions', () => {
    expect(screenSource).toContain('testID="action.pagedCanvas.error.retry"');
    expect(screenSource).toContain('testID="action.pagedCanvas.error.back"');
    expect(screenSource).toContain('accessibilityLabel="重试加载分页笔记"');
  });
});

describe('paged OCR region actions localization', () => {
  test('region cancel/recognize are Chinese and accessible', () => {
    expect(screenSource).toContain('accessibilityLabel="取消区域识别"');
    expect(screenSource).toContain('accessibilityLabel="识别选中区域文字"');
    expect(screenSource).not.toContain('>Cancel</Text>');
    expect(screenSource).not.toContain('>Recognize</Text>');
  });
});

describe('NA-PAGED-10 page background picker', () => {
  test('offers the four backgrounds the native styleConfig understands', () => {
    const start = screenSource.indexOf('const PAGE_STYLE_OPTIONS');
    const end = screenSource.indexOf('];', start);
    const block = screenSource.slice(start, end);
    ['blank', 'lined', 'grid', 'dotted'].forEach(key => {
      expect(block).toContain(`key: '${key}'`);
    });
    // 原生侧只认这三个之外的值会回退 blank，避免 JS 单方面加不存在的模板。
    const native = require('fs').readFileSync(
      path.join(__dirname, '..', '..', '..', '..', 'ios', 'NativePagedNoteView', 'NativePagedNoteView.m'),
      'utf8',
    );
    ['blank', 'lined', 'grid', 'dotted'].forEach(key => {
      expect(native).toContain(`"${key}"`);
    });
  });

  test('header entry opens the picker and selection persists to Realm', () => {
    expect(screenSource).toContain('testID="action.pagedCanvas.pageStyle"');
    expect(screenSource).toContain('setPageStylePickerVisible(true)');
    expect(screenSource).toContain('testID="modal.pagedCanvas.pageStyle"');

    const start = screenSource.indexOf('const handleSelectPageStyle');
    const end = screenSource.indexOf('const dispatchExportNote');
    const handler = screenSource.slice(start, end);
    expect(handler).toContain('setPageStyle(nextStyle)');
    expect(handler).toContain('note.pageStyle = nextStyle');
    expect(handler).toContain('setPageStylePickerVisible(false)');
  });

  test('selected style reaches the native view through styleConfig', () => {
    expect(screenSource).toContain("styleConfig={{ background: pageStyle || 'blank' }}");
    // 选项回调带上 key，而不是只关闭弹窗。
    expect(screenSource).toContain('onPress={() => handleSelectPageStyle(option.key)}');
  });
});

describe('NA-PAGED-07 title rename, image and PDF share', () => {
  test('header exposes rename/share entries and the title editor modal', () => {
    expect(screenSource).toContain('testID="action.pagedCanvas.rename"');
    expect(screenSource).toContain('testID="action.pagedCanvas.shareImage"');
    expect(screenSource).toContain('testID="action.pagedCanvas.exportPdf"');
    expect(screenSource).toContain('testID="pagedCanvas.titleEditor"');
    expect(screenSource).toContain('title={displayTitle ||');
  });

  test('rename writes through notesApi.updateNote and rolls back on failure', () => {
    const start = screenSource.indexOf('const handleRenameNote');
    const end = screenSource.indexOf('const handleShareImage');
    const handler = screenSource.slice(start, end);
    expect(handler).toContain('notesApi.updateNote(noteId, { title: trimmed })');
    expect(handler).toContain('setDisplayTitle(previous)');
    expect(handler).toContain("Alert.alert('重命名失败'");
  });

  test('share captures the native view and reports failures visibly', () => {
    const start = screenSource.indexOf('const handleShareImage');
    const end = screenSource.indexOf('const dispatchExportNote');
    const handler = screenSource.slice(start, end);
    expect(handler).toContain('shareViewAsImage(noteViewRef.current');
    expect(handler).toContain("Alert.alert('分享失败'");
  });

  test('PDF export captures the native view and reports failures visibly', () => {
    const start = screenSource.indexOf('const handleExportPdf');
    const end = screenSource.indexOf('const dispatchExportNote');
    const handler = screenSource.slice(start, end);
    expect(handler).toContain('shareViewAsPdf(noteViewRef.current');
    expect(handler).toContain("'导出 PDF 失败'");
  });
});
