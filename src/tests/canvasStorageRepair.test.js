/**
 * 画布保存链路静态契约（AUD-G-015）。
 */
const fs = require('fs');
const path = require('path');

const read = relativePath =>
  fs.readFileSync(path.resolve(__dirname, relativePath), 'utf8');

describe('画布保存链路契约（AUD-G-015）', () => {
  test('无限画布存储只使用真实存在的 realmService API 与 canvases schema', () => {
    const storage = read('../services/offline/infiniteCanvasStorage.js');

    expect(storage).toContain("this.collectionName = 'canvases'");
    expect(storage).toContain('realmService.create');
    expect(storage).toContain('realmService.findById');
    expect(storage).toContain('realmService.find');
    expect(storage).toContain('realmService.update');
    expect(storage).toContain('realmService.deleteById');
    expect(storage).not.toMatch(
      /realmService\.(saveData|getData|getAllData|updateData|deleteData|clearCollection)/,
    );
  });

  test('画布保存不再写入运行时未注册的 InfiniteCanvas schema', () => {
    const canvasService = read('../services/canvas/canvasService.js');
    const saveButton = read('../components/common/SaveButton.js');

    expect(canvasService).not.toContain("realm.create('InfiniteCanvas'");
    expect(saveButton).not.toContain("realm.create('InfiniteCanvas'");
    expect(saveButton).toContain("realm.create('canvases'");
    expect(saveButton).toContain('buildCanvasRecord');
  });
});
