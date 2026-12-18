/**
 * Wave 4 批次 17 契约：群组列表与邀请屏四态。
 *
 * - 群组列表与邀请各自维护 status/error，互不污染；
 * - 列表与邀请屏的加载/失败/空态使用 ScreenState，失败可重试；
 * - 邀请离线失败不再伪装成「暂无邀请」。
 */
const fs = require('fs');
const path = require('path');

const read = relativePath =>
  fs.readFileSync(path.resolve(__dirname, relativePath), 'utf8');

describe('群组域四态（UX-01）', () => {
  test('群组列表使用独立状态选择器与 ScreenState 四态', () => {
    const source = read('../components/groups/GroupList.js');
    expect(source).toContain('selectGroupListStatus');
    expect(source).toContain('selectGroupListError');
    expect(source).not.toContain('selectGroupsLoading');
    expect(source).not.toContain('ActivityIndicator');
    expect(source).toContain("status === 'idle' || isFetching");
    expect(source).toContain('scope="groups.list"');
    expect(source).toContain('title="群组列表加载失败"');
    expect(source).toContain('onRetry={loadGroups}');
    expect(source).toContain('state.groups.list.refreshError');
    expect(source).toContain('action.groups.list.retry');
  });

  test('邀请屏加载/失败/空态使用 ScreenState，失败可重试', () => {
    const source = read('../screens/groups/InvitationsScreen.js');
    expect(source).toContain('selectGroupInvitationsStatus');
    expect(source).toContain('selectGroupInvitationsError');
    expect(source).not.toContain('selectGroupsLoading');
    expect(source).not.toContain('networkErrorService');
    expect(source).toContain("status === 'idle' || isFetching");
    expect(source).toContain('scope="groups.invitations"');
    expect(source).toContain('title="群组邀请加载失败"');
    expect(source).toContain('onRetry={loadInvitations}');
    expect(source).toContain('state.group.invitations.actionError');
  });

  test('群组列表屏的邀请失败只影响邀请横幅，并提供单独重试', () => {
    const source = read('../screens/groups/GroupsScreen.js');
    expect(source).toContain('selectGroupInvitationsStatus');
    expect(source).toContain('selectGroupInvitationsError');
    expect(source).not.toContain('selectGroupsLoading');
    expect(source).not.toContain('ActivityIndicator');
    expect(source).toContain('action.groups.screen.retryInvitations');
    expect(source).toContain('onPress={refreshInvitations}');
  });

  test('切片为两个列表维护独立 status/error，邀请失败不再返回空数组', () => {
    const source = read('../redux/slices/groupsSlice.js');
    expect(source).toContain("groupsStatus: 'idle'");
    expect(source).toContain("invitationsStatus: 'idle'");
    expect(source).toContain('state.groupsStatus = \'loading\'');
    expect(source).toContain('state.invitationsStatus = \'loading\'');
    expect(source).toContain("return rejectWithValue(error.message || '获取群组邀请失败')");
    expect(source).not.toContain('if (isLikelyNetworkError(error)) {\n        return [];');
  });
});
