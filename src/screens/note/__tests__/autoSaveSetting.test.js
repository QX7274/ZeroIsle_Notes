/**
 * 设置页的“自动保存”开关必须真正影响编辑器定时器。
 *
 * 第一百一十五批（NA-STACK-08）：定时器已抽到 `useAutoSaveTimer`，
 * 其行为由 `src/hooks/__tests__/useAutoSaveTimer.test.js` 用假定时器验证；
 * 这里只保留接线锚点，防止三个编辑器退回各自内联的 setTimeout 而绕过开关。
 */
const fs = require('fs');
const path = require('path');

const files = [
  path.join(__dirname, '../SkiaPagedCanvasScreenNative.js'),
  path.join(__dirname, '../../canvas/FluidInfiniteCanvasScreenNative.js'),
  path.join(__dirname, '../CardNoteScreen.js'),
];

describe('自动保存设置接线', () => {
  test.each(files)('%s 通过 useAutoSaveTimer 并受 settings.autoSave 控制', (file) => {
    const source = fs.readFileSync(file, 'utf8');
    expect(source).toContain('useAutoSaveTimer({');
    expect(source).toContain('state.settings?.autoSave !== false');
    expect(source).toContain('enabled: autoSaveEnabled');
    // 旧实现：在组件内直接排程 3s/8s 的自动保存，静态测试无法证明开关生效。
    expect(source).not.toMatch(/autoSaveTimerRef\.current\s*=\s*setTimeout/);
    expect(source).not.toMatch(/autoSaveTimeoutRef\.current\s*=\s*setTimeout/);
  });

  test('关闭自动保存不会移除退出保存', () => {
    const paged = fs.readFileSync(files[0], 'utf8');
    expect(paged).toContain('if (hasUnsavedChanges && noteView && noteId)');
    expect(paged).toContain('dispatchExportNote()');
  });
});
