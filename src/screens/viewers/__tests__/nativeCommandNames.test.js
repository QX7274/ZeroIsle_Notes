import fs from 'fs';
import path from 'path';

const ROOT = path.resolve(__dirname, '../../..');

const read = relativePath => fs.readFileSync(path.join(ROOT, relativePath), 'utf8');

describe('PDF / 无限画布原生命令名契约', () => {
  it('PDF 不再发送数字命令 ID', () => {
    const source = read('screens/viewers/PDFViewerNative.js');
    expect(source).not.toMatch(/GO_TO_PAGE:\s*'1'/);
    expect(source).not.toMatch(/EXPORT_PDF:\s*'7'/);
    expect(source).not.toMatch(/ADD_TEXT_ANNOTATION:\s*'6'/);
    expect(source).toContain("GO_TO_PAGE: 'goToPage'");
    expect(source).toContain("EXPORT_PDF: 'exportAnnotations'");
    expect(source).toContain("ADD_TEXT_ANNOTATION: 'addTextAnnotation'");
  });

  it('无限画布不再发送数字命令 ID', () => {
    const source = read('screens/canvas/FluidInfiniteCanvasScreenNative.js');
    expect(source).not.toMatch(/EXPORT_CANVAS:\s*'3'/);
    expect(source).not.toMatch(/ADD_TEXT_ELEMENT:\s*'2'/);
    expect(source).toContain("EXPORT_CANVAS: 'exportCanvas'");
    expect(source).toContain("ADD_TEXT_ELEMENT: 'addTextElement'");
    expect(source).toContain("UNDO: 'undo'");
    expect(source).toContain("REDO: 'redo'");
  });

  it('bridge 暴露命名命令，避免调用方再拼数字', () => {
    const source = read('hooks/useNativeToolbarBridge.js');
    expect(source).toContain("dispatchCommand(nativeViewRef, viewType, 'setPage'");
    expect(source).toContain("dispatchCommand(nativeViewRef, viewType, 'exportAnnotations'");
    expect(source).toContain('const exportPDF');
    expect(source).toContain('const exportCanvas');
  });
});
