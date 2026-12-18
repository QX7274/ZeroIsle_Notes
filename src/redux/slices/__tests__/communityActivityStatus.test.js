/**
 * 社区活动流状态隔离：活动流请求不再占用共享 isLoading/error，
 * 也不清除其他列表的错误。
 */
import reducer, {
  fetchActivity,
  fetchNotifications,
  selectActivityError,
  selectActivityStatus,
  selectNotificationsError,
} from '../communitySlice';

const activityArg = { page: 1, pageSize: 20 };
const notificationsArg = { page: 1, pageSize: 20 };

const reduce = (state, action) => reducer(state, action);

describe('communitySlice 活动流状态', () => {
  test('初始状态为 idle 且无错误', () => {
    const state = reduce(undefined, { type: '@@INIT' });

    expect(selectActivityStatus({ community: state })).toBe('idle');
    expect(selectActivityError({ community: state })).toBeNull();
  });

  test('活动流 pending 不占用共享 isLoading/error', () => {
    const state = reduce(
      undefined,
      fetchActivity.pending('req-1', activityArg),
    );

    expect(selectActivityStatus({ community: state })).toBe('loading');
    expect(state.isLoading).toBe(false);
    expect(state.error).toBeNull();
  });

  test('活动流失败写入自己的错误，不清除通知错误', () => {
    const notificationFailed = reduce(
      reduce(undefined, fetchNotifications.pending('req-n', notificationsArg)),
      fetchNotifications.rejected(
        new Error('network'),
        'req-n',
        notificationsArg,
        '获取通知失败',
      ),
    );
    const state = reduce(
      notificationFailed,
      fetchActivity.rejected(
        new Error('network'),
        'req-a',
        activityArg,
        '活动动态暂不支持',
      ),
    );

    expect(selectActivityStatus({ community: state })).toBe('failed');
    expect(selectActivityError({ community: state })).toBe('活动动态暂不支持');
    expect(selectNotificationsError({ community: state })).toBe('获取通知失败');
    expect(state.error).toBeNull();
  });
});
