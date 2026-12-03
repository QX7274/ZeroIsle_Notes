/**
 * iOS 无限画布墨迹契约。
 *
 * 历史问题：无限画布的笔迹只按条目里的单一 width 画折线，
 * 压感/速度/收锋全部失效，而且落笔过程中没有实时预览（抬手才出现）。
 * 这里锁住三件事：逐点宽度被记录、重绘走 InkCore 轮廓、实时预览与落笔同式。
 */
const fs = require('fs');
const path = require('path');

const repoRoot = path.resolve(__dirname, '../../..');
const source = fs.readFileSync(
  path.join(repoRoot, 'ios/NativeInfiniteCanvasView/NativeInfiniteCanvasView.m'),
  'utf8'
);

describe('iOS 无限画布 InkCore 接入', () => {
  it('引入 InkCore 并记录逐点宽度', () => {
    expect(source).toContain('#import "../InkKit/InkCore.h"');
    expect(source).toContain('currentStrokeWidths');
    expect(source).toContain('@"widths"');
  });

  it('重绘历史笔迹使用逐点宽度轮廓，并保留旧条目定宽回退', () => {
    expect(source).toContain('ZIInkVariableWidthPath');
    expect(source).toContain('storedWidths.count == points.count');
    // 旧笔记没有 widths，必须仍能按原折线绘制，不能空白。
    expect(source).toContain('CGContextAddLineToPoint');
  });

  it('落笔过程有实时预览，抬手后清理', () => {
    expect(source).toContain('- (void)updateStrokePreview');
    expect(source).toContain('- (void)clearStrokePreview');
    expect(source).toContain('[self updateStrokePreview]');
    expect(source).toContain('[self clearStrokePreview]');
  });

  it('导出/导入保留逐点宽度，重启后笔迹不回退成定宽', () => {
    expect(source).toContain('@"widths": widthsOut');
    expect(source).toContain('raw[@"widths"]');
    expect(source).toContain('widthValues');
  });

  it('用 coalescedTouches 喂点，避免 240Hz 采样被压成每帧一个点', () => {
    expect(source).toContain('coalescedTouchesForTouch');
    expect(source).toContain('zipCoalescedTouchHandler');
    expect(source).toContain('if (!self.coalescedStrokeActive)');
  });

  it('Pencil 压感/侧锋进入线宽，且受 toolConfig 开关控制', () => {
    expect(source).toContain('ZIPressurePanGestureRecognizer');
    expect(source).toContain('UITouchTypePencil');
    expect(source).toContain('pressureEnabled');
    expect(source).toContain('tiltEnabled');
    expect(source).toContain('0.35 + 0.65 * self.currentInputForce');
  });
});
