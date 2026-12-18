/**
 * NA-UX-17：关键路径性能埋点源码契约。
 *
 * 运行时逻辑由 `utils/__tests__/performanceMonitor.test.js` 覆盖；这里保证
 * 首屏列表、编辑器保存、分页/无限画布加载三条路径没有在后续重构中丢掉埋点。
 * 时间预算本身不在这里断言，避免不同机器上的 flaky。
 */
const fs = require('fs');
const path = require('path');

const read = relativePath =>
  fs.readFileSync(path.resolve(__dirname, relativePath), 'utf8');

describe('NA-UX-17 关键路径性能埋点', () => {
  test('首页列表加载记录 home.list.load', () => {
    const source = read('../screens/common/HomeScreen.js');
    expect(source).toContain("startMeasurement('home.list.load')");
    expect(source).toContain('finishMeasurement(loadMeasurement)');
  });

  test('编辑器保存记录 editor.save（含自动保存标记）', () => {
    const source = read('../screens/note/NoteEditorScreen.js');
    expect(source).toContain("startMeasurement('editor.save'");
    expect(source).toContain('auto: Boolean(options.auto)');
    expect(source).toContain('finishMeasurement(saveMeasurement)');
  });

  test('分页与无限画布加载记录 canvas.load', () => {
    const paged = read('../screens/note/SkiaPagedCanvasScreenNative.js');
    const infinite = read('../screens/canvas/FluidInfiniteCanvasScreenNative.js');

    for (const source of [paged, infinite]) {
      expect(source).toContain("startMeasurement('canvas.load'");
      expect(source).toContain('finishMeasurement(loadMeasurement)');
    }
    expect(paged).toContain("screen: 'paged'");
    expect(infinite).toContain("screen: 'infinite'");
  });
});
