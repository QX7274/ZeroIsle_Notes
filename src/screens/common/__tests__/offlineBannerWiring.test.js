/**
 * 离线状态条接线（NA-UX-12）：首页与编辑器都挂载 `OfflineBanner`。
 * 组件行为（在线隐藏/离线提示/恢复后消失）由 OfflineBanner.test.js 覆盖。
 */
const fs = require('fs');
const path = require('path');

const read = relativePath =>
  fs.readFileSync(path.resolve(__dirname, relativePath), 'utf8');

describe('离线状态条接线', () => {
  test('首页挂载离线状态条', () => {
    const home = read('../HomeScreen.js');
    expect(home).toContain(
      "import OfflineBanner from '../../components/common/OfflineBanner'",
    );
    expect(home).toContain('<OfflineBanner />');
  });

  test('笔记编辑器挂载离线状态条', () => {
    const editor = read('../../note/NoteEditorScreen.js');
    expect(editor).toContain(
      "import OfflineBanner from '../../components/common/OfflineBanner'",
    );
    expect(editor).toContain('<OfflineBanner />');
  });

  test('笔记列表屏挂载离线状态条', () => {
    const list = read('../../note/NoteListScreen.js');
    expect(list).toContain(
      "import OfflineBanner from '../../components/common/OfflineBanner'",
    );
    expect(list).toContain('<OfflineBanner />');
  });

  test('状态条接入网络监听与读屏语义', () => {
    const banner = read('../../../components/common/OfflineBanner.js');
    expect(banner).toContain("import useNetworkStatus from '../../hooks/useNetworkStatus'");
    expect(banner).toContain('accessibilityRole="alert"');
    expect(banner).toContain('accessibilityLiveRegion="polite"');
    expect(banner).toContain('当前离线，修改将在联网后同步');
  });
});
