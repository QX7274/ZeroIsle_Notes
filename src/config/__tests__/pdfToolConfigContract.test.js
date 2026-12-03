/**
 * iOS PDF 画布的 setToolConfig 契约：
 * 工具栏每次变更都会下发完整 toolConfig，PDF 端至少必须消费 strokeWidth 与 opacity，
 * 否则同一个手写面板在 PDF 页面上的粗细/透明度调节没有任何效果。
 */
const fs = require('fs');
const path = require('path');

const source = fs.readFileSync(
  path.join(__dirname, '../../../ios/NativePDFView/NativePDFView.m'),
  'utf8',
);

const setToolConfig = source.slice(
  source.indexOf('- (void)setToolConfig:(NSString *)configJson'),
  source.indexOf('- (void)cleanupCurrentTool'),
);

describe('iOS NativePDFView setToolConfig', () => {
  test('parses the requested width from strokeWidth/size', () => {
    expect(setToolConfig).toContain('config[@"strokeWidth"]');
    expect(setToolConfig).toContain('config[@"size"]');
    expect(setToolConfig).toContain('currentStrokeWidth = widthValue.doubleValue');
  });

  test('parses opacity and clamps it to 0..1', () => {
    expect(setToolConfig).toContain('config[@"opacity"]');
    expect(setToolConfig).toContain('currentStrokeOpacity');
    expect(setToolConfig).toContain('MAX(0.0, MIN(1.0, opacityValue.doubleValue))');
  });

  test('applies opacity to live strokes and committed annotations', () => {
    expect(source).toContain(
      'self.currentStrokeLayer.strokeColor = [self.currentStrokeColor colorWithAlphaComponent:self.currentStrokeOpacity].CGColor',
    );
    expect(source).toContain(
      'annotation.color = [self.currentStrokeColor colorWithAlphaComponent:self.currentStrokeOpacity]',
    );
  });
});
