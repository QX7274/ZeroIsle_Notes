/**
 * Wave 4 批次 12 契约：社区通知/粉丝/关注的状态按域隔离。
 *
 * 三屏不得再读取社区切片的共享 isLoading/error，否则一个列表的请求会
 * 在另一个列表上短暂显示加载或错误。
 */
const fs = require('fs');
const path = require('path');

const read = relativePath =>
  fs.readFileSync(path.resolve(__dirname, relativePath), 'utf8');

describe('社区列表状态隔离（UX-01）', () => {
  test('通知列表使用自己的 status/error', () => {
    const source = read('../screens/community/NotificationsScreen.js');
    expect(source).toContain('selectNotificationsStatus');
    expect(source).toContain('selectNotificationsError');
    expect(source).not.toContain('selectIsLoading');
    expect(source).not.toContain('selectError,');
  });

  test('粉丝列表使用自己的 status/error', () => {
    const source = read('../screens/community/FollowersScreen.js');
    expect(source).toContain('selectFollowersStatus');
    expect(source).toContain('selectFollowersError');
    expect(source).not.toContain('selectIsLoading');
    expect(source).not.toContain('selectError,');
  });

  test('关注列表使用自己的 status/error', () => {
    const source = read('../screens/community/FollowingScreen.js');
    expect(source).toContain('selectFollowingStatus');
    expect(source).toContain('selectFollowingError');
    expect(source).not.toContain('selectIsLoading');
    expect(source).not.toContain('selectError,');
  });
});
