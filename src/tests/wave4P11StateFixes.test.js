/**
 * Wave 4 批次 11 契约：社区通知/粉丝/关注三屏接入统一四态。
 *
 * - 加载失败不得再渲染成带「刷新」按钮的空态；
 * - 空列表时加载态必须有占位，不能留白；
 * - 错误态重试与空态刷新都要真正重跑当前列表请求。
 */
const fs = require('fs');
const path = require('path');

const read = relativePath =>
  fs.readFileSync(path.resolve(__dirname, relativePath), 'utf8');

describe('社区三屏四态（UX-01）', () => {
  test('通知列表：加载/失败/空态分离，失败可重试', () => {
    const source = read('../screens/community/NotificationsScreen.js');
    expect(source).toContain('scope="community.notifications"');
    expect(source).toContain('if (isLoading)');
    expect(source).toContain('if (error)');
    expect(source).toContain('onRetry={handleRefresh}');
    expect(source).toContain('onAction={handleRefresh}');
    expect(source).toContain('ListEmptyComponent={renderEmpty}');
    expect(source).not.toContain('retryEmpty');
  });

  test('粉丝列表：加载/失败/空态分离，失败可重试', () => {
    const source = read('../screens/community/FollowersScreen.js');
    expect(source).toContain('scope="community.followers"');
    expect(source).toContain('if (isLoading)');
    expect(source).toContain('if (error)');
    expect(source).toContain('onRetry={handleRefresh}');
    expect(source).toContain('onAction={handleRefresh}');
    expect(source).toContain('ListEmptyComponent={renderEmpty}');
    expect(source).not.toContain('retryEmpty');
  });

  test('关注列表：加载/失败/空态分离，失败可重试', () => {
    const source = read('../screens/community/FollowingScreen.js');
    expect(source).toContain('scope="community.following"');
    expect(source).toContain('if (isLoading)');
    expect(source).toContain('if (error)');
    expect(source).toContain('onRetry={handleRefresh}');
    expect(source).toContain('onAction={handleRefresh}');
    expect(source).toContain('ListEmptyComponent={renderEmpty}');
    expect(source).not.toContain('retryEmpty');
  });

  test('三屏错误文案统一走 resolveStateMessage', () => {
    [
      '../screens/community/NotificationsScreen.js',
      '../screens/community/FollowersScreen.js',
      '../screens/community/FollowingScreen.js',
    ].forEach(relativePath => {
      const source = read(relativePath);
      expect(source).toContain('resolveStateMessage(error)');
    });
  });
});
