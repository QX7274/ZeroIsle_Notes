/**
 * iOS 墨迹核心契约守卫。
 *
 * 背景：NativePagedNoteView.m 依赖 header-only 的 ios/InkKit/InkCore.h。
 * 该文件曾在合并中整体丢失，而 .m 里到处调用 ZIInk* —— Xcode 直到编译到该目标
 * 才报 "use of undeclared identifier"，CI 又不构建 iOS，于是长期无人发现。
 *
 * 这里用源码级断言把「.m 引用的符号必须在 header 里定义」钉住：
 * 不启动 Xcode、不依赖 Pods，Jest 就能在提交前发现 iOS 目标已经不可编译。
 */

const fs = require('fs');
const path = require('path');

const repoRoot = path.resolve(__dirname, '../../..');
const headerPath = path.join(repoRoot, 'ios/InkKit/InkCore.h');
const implementationPath = path.join(
  repoRoot,
  'ios/NativePagedNoteView/NativePagedNoteView.m'
);

const read = (file) => fs.readFileSync(file, 'utf8');

describe('iOS InkCore 契约', () => {
  it('NativePagedNoteView 引入的 InkCore.h 真实存在', () => {
    expect(fs.existsSync(headerPath)).toBe(true);
    expect(read(implementationPath)).toContain('#import "../InkKit/InkCore.h"');
  });

  it('实现文件引用的 ZIInk 符号都在 header 中有定义', () => {
    const implementation = read(implementationPath);
    const header = read(headerPath);

    // 抓取 .m 里所有 ZIInk 开头的标识符；结构体类型 ZIInkParams 也算契约的一部分。
    const used = new Set(implementation.match(/\bZIInk[A-Za-z0-9_]*/g) || []);
    expect(used.size).toBeGreaterThan(0);

    const missing = [...used].filter((symbol) => {
      if (symbol === 'ZIInkParams') {
        return !/typedef\s+struct\s*\{[\s\S]*?\}\s*ZIInkParams\s*;/.test(header);
      }
      // 函数：header 里必须有同名定义（static inline 或普通函数均可）。
      return !new RegExp(`\\b${symbol}\\s*\\(`).test(header);
    });

    expect(missing).toEqual([]);
  });

  it('参数解析覆盖笔型、压感、收锋、平滑与 marker 定宽', () => {
    const header = read(headerPath);
    ['ZIInkParamsFromToolConfig', 'ZIInkSampleWidth', 'ZIInkTaperWidths', 'ZIInkVariableWidthPath'].forEach(
      (symbol) => expect(header).toContain(symbol)
    );
    expect(header).toContain('penProfile');
    expect(header).toContain('pressureSensitivity');
    expect(header).toContain('taperIn');
    expect(header).toContain('fixedWidth');
  });
});
