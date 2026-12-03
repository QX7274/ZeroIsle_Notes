/**
 * iOS PDF 填充契约。
 *
 * PDFKit 的 Ink 注释只会描边，shapeFillEnabled 过去在 iOS PDF 上被工具栏直接隐藏。
 * 现在用 ZIFilledInkAnnotation 覆写 drawWithBox:inContext: 自行填充；这里锁住
 * 「配置解析 → 建注释 → 绘制 → 导出/导入」整条链路，避免以后又被悄悄摘掉。
 */
const fs = require('fs');
const path = require('path');

const source = fs.readFileSync(
  path.join(__dirname, '../../../ios/NativePDFView/NativePDFView.m'),
  'utf8',
);

describe('iOS NativePDFView shape fill', () => {
  test('defines a drawable filled-ink annotation subclass', () => {
    expect(source).toContain('@interface ZIFilledInkAnnotation : PDFAnnotation');
    expect(source).toContain(
      '- (void)drawWithBox:(PDFDisplayBox)box inContext:(CGContextRef)context'
    );
    expect(source).toContain('PDFAnnotationKeyInklist');
    expect(source).toContain('CGContextFillPath(context)');
  });

  test('parses the fill flag from toolConfig and updates the preview', () => {
    expect(source).toContain('config[@"fill"]');
    expect(source).toContain('self.shapeFillEnabled = [config[@"fill"] boolValue]');
    expect(source).toContain(
      'self.shapePreviewLayer.fillColor = self.shapeFillEnabled ? self.currentStrokeColor.CGColor : nil'
    );
  });

  test('creates the filled subclass only when fill is enabled', () => {
    expect(source).toContain(
      'Class annotationClass = self.shapeFillEnabled ? [ZIFilledInkAnnotation class] : [PDFAnnotation class]'
    );
    expect(source).toContain('initWithBounds:mediaBox');
    expect(source).toContain('annotation.contents');
  });

  test('round-trips fill through export and import', () => {
    expect(source).toContain('strokeObj[@"fill"] = @([meta[@"fill"] boolValue])');
    expect(source).toContain('BOOL wantsFill = [strokeData[@"fill"] boolValue]');
    expect(source).toContain('wantsFill ? [ZIFilledInkAnnotation class] : [PDFAnnotation class]');
    expect(source).toContain('metaDict[@"fill"] = @YES');
  });
});
