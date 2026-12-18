/**
 * Wave 4 批次 19 契约：提醒详情与版本历史抽屉四态。
 *
 * - 提醒详情加载失败不再直接返回上一页，改为错误态 + 重试；
 * - 有列表快照时优先展示快照，不被全屏加载遮住；
 * - 版本历史加载/失败/空态接入 ScreenState，失败可重试。
 */
const fs = require('fs');
const path = require('path');

const read = relativePath =>
  fs.readFileSync(path.resolve(__dirname, relativePath), 'utf8');

describe('提醒详情四态（UX-01）', () => {
  test('加载失败保留页面并显示错误态，不再自动返回', () => {
    const source = read('../screens/reminder/ReminderDetailScreen.js');
    expect(source).toContain('import { ScreenState, resolveStateMessage }');
    expect(source).toContain('const [loadError, setLoadError] = useState(null)');
    expect(source).toContain('setLoadError(error)');
    expect(source).toContain('if (loadError && !reminder)');
    expect(source).toContain('title="提醒详情加载失败"');
    expect(source).toContain('onRetry={fetchReminderDetail}');
    expect(source).toContain('testID="screen.reminder.detail.error"');
    expect(source).not.toContain('获取提醒详情失败，已返回上一页');
  });

  test('已有列表快照时优先展示页面，加载只在无快照时全屏', () => {
    const source = read('../screens/reminder/ReminderDetailScreen.js');
    expect(source).toContain('if (loading && !reminder)');
    expect(source).toContain('当前使用列表快照展示详情，联网后可获取最新数据');
    expect(source).toContain('testID="screen.reminder.detail.loading"');
  });
});

describe('版本历史抽屉四态（UX-01）', () => {
  test('加载/失败/空态使用 ScreenState，失败可重试', () => {
    const source = read('../screens/note/components/VersionHistoryDrawer.js');
    expect(source).toContain('scope="note.versionHistory"');
    expect(source).toContain('title="历史版本加载失败"');
    expect(source).toContain('onRetry={() => load(page)}');
    expect(source).toContain('icon="history"');
    expect(source).toContain('title="暂无版本"');
    expect(source).not.toContain('ActivityIndicator');
    expect(source).not.toContain("color: 'red'");
  });
});
