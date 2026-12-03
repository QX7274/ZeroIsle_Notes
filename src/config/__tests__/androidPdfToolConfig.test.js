/**
 * Android PDF 画布的 setToolConfig 契约：
 * 工具栏会下发 opacity，原生如果只当未知键丢弃，PDF 页面上的透明度滑块就是假的。
 */
const fs = require('fs');
const path = require('path');

const source = fs.readFileSync(
  path.join(
    __dirname,
    '../../../android/app/src/main/java/com/zeroisle_notes/nativepdf/NativePDFView.java',
  ),
  'utf8',
);

describe('Android NativePDFView setToolConfig', () => {
  test('parses opacity and clamps it to 0..1', () => {
    expect(source).toContain('private float currentStrokeOpacity');
    expect(source).toContain('config.has("opacity")');
    expect(source).toContain('Math.min(1.0, config.optDouble("opacity"');
  });

  test('applies opacity to the pen paint alpha', () => {
    expect(source).toContain(
      'currentPaint.setAlpha(Math.round(currentPaint.getAlpha() * currentStrokeOpacity))',
    );
  });

  test('persists and restores the shape fill style', () => {
    expect(source).toContain(
      'strokeObj.put("fill", stroke.paint.getStyle() == Paint.Style.FILL)',
    );
    expect(source).toContain('strokeObj.optBoolean("fill", false)');
  });
});
