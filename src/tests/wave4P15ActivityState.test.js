/**
 * Wave 4 批次 15 契约：社区活动流状态隔离与四态。
 *
 * - 活动流使用自己的 status/error，不再受信息流请求影响；
 * - 「暂未开放」仍与普通加载失败分开，空态与错误态不再复用。
 */
const fs = require('fs');
const path = require('path');

const read = relativePath =>
  fs.readFileSync(path.resolve(__dirname, relativePath), 'utf8');

describe('社区活动流四态（UX-01 / AUD-E-001）', () => {
  test('活动流使用自己的状态选择器', () => {
    const source = read('../screens/community/ActivityScreen.js');
    expect(source).toContain('selectActivityStatus');
    expect(source).toContain('selectActivityError');
    expect(source).not.toContain('selectIsLoading');
    expect(source).not.toContain('selectError,');
  });

  test('加载/错误/暂未开放/空态使用 ScreenState 且锚点保留', () => {
    const source = read('../screens/community/ActivityScreen.js');
    expect(source).toContain('scope="community.activity"');
    expect(source).toContain('status="loading"');
    expect(source).toContain('title="活动动态加载失败"');
    expect(source).toContain('onRetry={handleRefresh}');
    expect(source).toContain('state.community.activity.unsupported');
    expect(source).toContain('action.community.activity.backFromEmpty');
    expect(source).toContain('state.community.activity.empty');
    expect(source).toContain('action.community.activity.retryEmpty');
    expect(source).toContain('ListEmptyComponent={renderEmpty}');
  });
});
