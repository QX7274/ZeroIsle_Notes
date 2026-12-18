/**
 * Wave 4 批次 18 契约：群组详情、成员与邀请候选四态。
 *
 * - 详情与成员各自维护 status/error，不再共享群组切片的单槽字段；
 * - 详情/成员/候选列表加载与失败使用 ScreenState，失败可重试；
 * - 邀请候选搜索失败不再与「没有找到候选用户」空态同时出现。
 */
const fs = require('fs');
const path = require('path');

const read = relativePath =>
  fs.readFileSync(path.resolve(__dirname, relativePath), 'utf8');

describe('群组详情/成员四态（UX-01）', () => {
  test('详情组件使用独立状态与 ScreenState，成员状态传给 MemberList', () => {
    const source = read('../components/groups/GroupDetail.js');
    expect(source).toContain('selectGroupDetailStatus');
    expect(source).toContain('selectGroupDetailError');
    expect(source).toContain('selectGroupMembersStatus');
    expect(source).toContain('selectGroupMembersError');
    expect(source).not.toContain('selectGroupsLoading');
    expect(source).not.toContain('ActivityIndicator');
    expect(source).not.toContain('networkErrorService');
    expect(source).toContain('scope="groups.detail"');
    expect(source).toContain('title="群组详情加载失败"');
    expect(source).toContain('status={membersStatus}');
    expect(source).toContain('error={membersError}');
  });

  test('成员列表加载/失败/空态使用 ScreenState 并可重试', () => {
    const source = read('../components/groups/MemberList.js');
    expect(source).toContain("status = 'succeeded'");
    expect(source).toContain("status === 'idle' || isFetching");
    expect(source).toContain('scope="groups.members"');
    expect(source).toContain('title="成员列表加载失败"');
    expect(source).toContain('onRetry={onRetry}');
  });

  test('邀请候选搜索失败优先渲染错误态，不再叠加空态', () => {
    const source = read('../screens/groups/InviteMembersScreen.js');
    expect(source).toContain('scope="groups.inviteCandidates"');
    expect(source).toContain('title="候选用户搜索失败"');
    expect(source).toContain('onRetry={canSearch ? () => performSearch(trimmedKeyword) : undefined}');
    expect(source).not.toContain('networkErrorService');
    expect(source).toContain('action.groups.inviteCandidates.retry');
    expect(source).toContain('state.group.invite.errorBanner');
  });

  test('切片为详情与成员维护独立 status/error', () => {
    const source = read('../redux/slices/groupsSlice.js');
    expect(source).toContain("detailStatus: 'idle'");
    expect(source).toContain("membersStatus: 'idle'");
    expect(source).toContain('state.detailStatus = \'loading\'');
    expect(source).toContain('state.membersStatus = \'loading\'');
    expect(source).toContain('selectGroupDetailStatus');
    expect(source).toContain('selectGroupMembersStatus');
  });
});
