/**
 * iOS PDF 逐点变宽契约。
 *
 * PDFKit 的 Ink 注释只有整笔 border.lineWidth，压感/收锋在 PDF 页面上会被压平。
 * 现在落笔时保存逐点 widths，用 ZIVariableInkAnnotation 自行绘制轮廓；这条链路
 * 很容易在后续重构里被“简化”回 addBezierPath，因此用源码断言锁住。
 */
const fs = require('fs');
const path = require('path');

const source = fs.readFileSync(
  path.join(__dirname, '../../../ios/NativePDFView/NativePDFView.m'),
  'utf8',
);

describe('iOS NativePDFView variable-width ink', () => {
  test('defines a subclass that draws from stored widths', () => {
    expect(source).toContain('@interface ZIVariableInkAnnotation : PDFAnnotation');
    expect(source).toContain('NSArray *widths = meta[@"widths"]');
    expect(source).toContain('ZIInkVariableWidthPath(points, widthValues');
  });

  test('collects one width per sampled point while drawing', () => {
    expect(source).toContain('@property (nonatomic, strong) NSMutableArray<NSNumber *> *currentStrokeWidths');
    expect(source).toContain('[self.currentStrokeWidths addObject:@(self.activeStrokeWidth)]');
    expect(source).toContain('[self updateVariableStrokePreview]');
  });

  test('persists widths in contents and exports them', () => {
    expect(source).toContain('strokeMeta[@"widths"] = [self.currentStrokeWidths copy]');
    expect(source).toContain('strokeObj[@"widths"] = meta[@"widths"]');
  });

  test('re-creates the variable subclass on import', () => {
    expect(source).toContain('BOOL wantsVariable = savedWidths.count >= 2');
    expect(source).toContain('annotationClass = wantsVariable ? [ZIVariableInkAnnotation class]');
    expect(source).toContain('metaDict[@"widths"] = savedWidths');
  });
});
