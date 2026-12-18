/**
 * 社区列表状态隔离：通知/粉丝/关注各自维护 loading 与 error，
 * 避免一个列表的失败污染另一个列表，或跨屏显示上一请求的错误。
 */
import reducer, {
  fetchFollowers,
  fetchFollowing,
  fetchNotifications,
  selectFollowersError,
  selectFollowersStatus,
  selectFollowingError,
  selectFollowingStatus,
  selectNotificationsError,
  selectNotificationsStatus,
} from '../communitySlice';

const followersArg = { userId: 'u-1', page: 1, pageSize: 20 };
const followingArg = { userId: 'u-1', page: 1, pageSize: 20 };
const notificationsArg = { page: 1, pageSize: 20 };

const reduce = (state, action) => reducer(state, action);

describe('communitySlice 列表状态隔离', () => {
  test('初始状态：三个列表均为 idle 且无错误', () => {
    const state = reduce(undefined, { type: '@@INIT' });

    expect(selectNotificationsStatus({ community: state })).toBe('idle');
    expect(selectFollowersStatus({ community: state })).toBe('idle');
    expect(selectFollowingStatus({ community: state })).toBe('idle');
    expect(selectNotificationsError({ community: state })).toBeNull();
    expect(selectFollowersError({ community: state })).toBeNull();
    expect(selectFollowingError({ community: state })).toBeNull();
  });

  test('粉丝 pending 只影响粉丝状态，不占用共享 isLoading', () => {
    const state = reduce(
      undefined,
      fetchFollowers.pending('req-1', followersArg),
    );

    expect(selectFollowersStatus({ community: state })).toBe('loading');
    expect(state.isLoading).toBe(false);
    expect(selectNotificationsStatus({ community: state })).toBe('idle');
  });

  test('粉丝失败写入自己的错误，不污染通知/关注', () => {
    const pending = reduce(
      undefined,
      fetchFollowers.pending('req-1', followersArg),
    );
    const state = reduce(
      pending,
      fetchFollowers.rejected(
        new Error('network'),
        'req-1',
        followersArg,
        '获取关注者失败',
      ),
    );

    expect(selectFollowersStatus({ community: state })).toBe('failed');
    expect(selectFollowersError({ community: state })).toBe('获取关注者失败');
    expect(selectNotificationsError({ community: state })).toBeNull();
    expect(selectFollowingError({ community: state })).toBeNull();
    expect(state.error).toBeNull();
  });

  test('关注列表请求不会清除粉丝列表的错误', () => {
    const failed = reduce(
      reduce(undefined, fetchFollowers.pending('req-1', followersArg)),
      fetchFollowers.rejected(
        new Error('network'),
        'req-1',
        followersArg,
        '获取关注者失败',
      ),
    );
    const state = reduce(
      failed,
      fetchFollowing.pending('req-2', followingArg),
    );

    expect(selectFollowersError({ community: state })).toBe('获取关注者失败');
    expect(selectFollowingStatus({ community: state })).toBe('loading');
  });

  test('通知成功只更新通知列表与分页', () => {
    const pending = reduce(
      undefined,
      fetchNotifications.pending('req-1', notificationsArg),
    );
    const state = reduce(
      pending,
      fetchNotifications.fulfilled(
        {
          notifications: [{ id: 'n-1', title: '欢迎', is_read: false }],
          pagination: { page: 1, totalPages: 1, totalItems: 1 },
        },
        'req-1',
        notificationsArg,
      ),
    );

    expect(selectNotificationsStatus({ community: state })).toBe('succeeded');
    expect(state.notifications).toHaveLength(1);
    expect(state.notificationsPagination.totalItems).toBe(1);
    expect(selectFollowersStatus({ community: state })).toBe('idle');
  });
});
