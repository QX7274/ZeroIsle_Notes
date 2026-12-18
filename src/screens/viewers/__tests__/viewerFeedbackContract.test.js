/**
 * NA-FILE-06 / NA-MDVIEW-03/08 回归契约：
 * - PDF 区域 OCR 失败/空结果必须有用户提示，不能静默返回空字符串；
 * - Markdown 查看器提供编辑/预览切换，预览走 AdvancedMarkdownPreview；
 * - 返回前等待保存，失败可留在页面。
 */
const fs = require('fs');
const path = require('path');

const pdfSource = fs.readFileSync(
  path.join(__dirname, '..', 'PDFViewerNative.js'),
  'utf8'
);
const mdSource = fs.readFileSync(
  path.join(__dirname, '..', 'MarkdownViewer.js'),
  'utf8'
);

describe('PDF region OCR feedback', () => {
  test('failure and empty result both alert the user', () => {
    expect(pdfSource).toContain("Alert.alert('识别失败'");
    expect(pdfSource).toContain("Alert.alert('提示', '未识别到文字')");
    expect(pdfSource).toContain('pendingOCRResolverRef.current && pendingOCRResolverRef.current(recognized');
  });

  test('print and save-as entries call native channels and surface failures (NA-FILE-11)', () => {
    expect(pdfSource).toContain('testID="action.pdfViewer.tool.print"');
    expect(pdfSource).toContain('testID="action.pdfViewer.tool.saveAs"');
    expect(pdfSource).toContain('await printPdfFile(source, title || \'PDF\')');
    expect(pdfSource).toContain('await savePdfFileAs(source, title || \'PDF\')');
    expect(pdfSource).toContain(`Alert.alert(\n        '打印失败'`);
    expect(pdfSource).toContain(`Alert.alert(\n        '另存为失败'`);
  });
});

describe('Markdown viewer preview and back-save', () => {
  test('preview toggle renders AdvancedMarkdownPreview and hides the TextInput', () => {
    expect(mdSource).toContain("testID=\"action.markdown.togglePreview\"");
    expect(mdSource).toContain('<AdvancedMarkdownPreview content={content}');
    expect(mdSource).toContain('preview && styles.hiddenInput');
    expect(mdSource).toContain("preview ? '编辑' : '预览'");
  });

  test('back waits for the latest save before leaving', () => {
    expect(mdSource).toContain('await saveLatestRef.current?.();');
    expect(mdSource).toContain("text: '仍然退出'");
    expect(mdSource).toContain('exitMarkdownViewer');
  });
});
