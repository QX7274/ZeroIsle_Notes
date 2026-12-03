/**
 * iOS PDF 局部擦除契约。
 *
 * PDFKit 不提供“擦掉一笔的中间一段”的 API；实现是拆注释：命中中段时把点序列
 * 切成若干连续段，每段重建为一条带 widths 的新墨迹。这里锁住关键步骤，防止后续
 * 为了“简化”又退回整条删除。
 */
const fs = require('fs');
const path = require('path');

const source = fs.readFileSync(
  path.join(__dirname, '../../../ios/NativePDFView/NativePDFView.m'),
  'utf8',
);

describe('iOS NativePDFView partial erase', () => {
  test('splits a hit stroke instead of deleting it outright', () => {
    expect(source).toContain('splitInkAnnotation:annotation');
    expect(source).toContain('NSMutableArray<NSArray<NSNumber *> *> *runs');
    expect(source).toContain('[page removeAnnotation:annotation]');
  });

  test('rebuilds each surviving run with widths', () => {
    expect(source).toContain('@"widths": widths');
    expect(source).toContain('PDFAnnotationKeyInklist');
    expect(source).toContain('[page addAnnotation:replacement]');
  });

  test('does not split filled shapes', () => {
    expect(source).toContain('if (meta[@"fill"] || meta[@"shape"]) return NO');
  });
});
