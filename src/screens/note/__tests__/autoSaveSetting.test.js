/**
 * 设置页的“自动保存”开关必须真正影响画布定时器；
 * 关闭后仍保留退出/后台保存，避免丢数据。
 */
const fs = require('fs');
const path = require('path');

const files = [
  path.join(__dirname, '../SkiaPagedCanvasScreenNative.js'),
  path.join(__dirname, '../../canvas/FluidInfiniteCanvasScreenNative.js'),
];

describe('自动保存设置', () => {
  test.each(files)('%s 读取 settings.autoSave', (file) => {
    const source = fs.readFileSync(file, 'utf8');
    expect(source).toContain('useSelector');
    expect(source).toContain('state.settings?.autoSave !== false');
    expect(source).toContain('if (!autoSaveEnabled)');
    expect(source).toContain('autoSaveEnabled, hasUnsavedChanges');
  });

  test('关闭自动保存不会移除退出保存', () => {
    const paged = fs.readFileSync(files[0], 'utf8');
    expect(paged).toContain('if (hasUnsavedChanges && noteView && noteId)');
    expect(paged).toContain('dispatchExportNote()');
  });
});
