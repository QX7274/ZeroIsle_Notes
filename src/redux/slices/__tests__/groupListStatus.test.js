jest.mock('../../../services/api/groupApi', () => ({
  getUserGroups: jest.fn(),
  getGroupDetail: jest.fn(),
  createGroup: jest.fn(),
  updateGroup: jest.fn(),
  deleteGroup: jest.fn(),
  generateJoinCode: jest.fn(),
  joinGroupByCode: jest.fn(),
  inviteUserToGroup: jest.fn(),
  searchGroupInviteCandidates: jest.fn(),
  getGroupMembers: jest.fn(),
  leaveGroup: jest.fn(),
  getGroupInvitations: jest.fn(),
  acceptGroupInvitation: jest.fn(),
  rejectGroupInvitation: jest.fn(),
  startScreenShare: jest.fn(),
  endScreenShare: jest.fn(),
  getGroupSharedScreens: jest.fn(),
  pauseScreenShare: jest.fn(),
  resumeScreenShare: jest.fn(),
}));

import reducer, {
  clearCreateError,
  clearJoinError,
  createGroup,
  fetchGroups,
  fetchGroupDetail,
  fetchGroupInvitations,
  fetchGroupMembers,
  joinGroupByCode,
  selectGroupCreateError,
  selectGroupCreateStatus,
  selectGroupDetailError,
  selectGroupDetailStatus,
  selectGroupJoinError,
  selectGroupJoinStatus,
  selectGroupListError,
  selectGroupListStatus,
  selectGroupInvitationsError,
  selectGroupInvitationsStatus,
  selectGroupMembersError,
  selectGroupMembersStatus,
} from '../groupsSlice';

const initialState = () => reducer(undefined, {type: '@@INIT'});

describe('群组列表状态隔离', () => {
  test('初始状态两个列表各自 idle，不占用共享加载槽', () => {
    const state = initialState();
    expect(state.groupsStatus).toBe('idle');
    expect(state.invitationsStatus).toBe('idle');
    expect(state.isLoading).toBe(false);
    expect(state.error).toBeNull();
  });

  test('fetchGroups 只更新群组列表状态，不写共享 isLoading/error', () => {
    let state = reducer(initialState(), fetchGroups.pending('req-1'));

    expect(state.groupsStatus).toBe('loading');
    expect(state.isLoading).toBe(false);

    state = reducer(
      state,
      fetchGroups.rejected(null, 'req-1', undefined, '获取群组列表失败')
    );

    expect(state.groupsStatus).toBe('failed');
    expect(selectGroupListStatus({groups: state})).toBe('failed');
    expect(selectGroupListError({groups: state})).toBe('获取群组列表失败');
    expect(state.isLoading).toBe(false);
    expect(state.error).toBeNull();

    state = reducer(
      state,
      fetchGroups.fulfilled([{id: 'group-1', name: '测试群组'}], 'req-1')
    );

    expect(state.groupsStatus).toBe('succeeded');
    expect(state.groupsError).toBeNull();
    expect(state.groups).toHaveLength(1);
  });

  test('邀请请求不覆盖群组列表状态，群组失败也不会影响邀请', () => {
    let state = reducer(
      initialState(),
      fetchGroups.rejected(null, 'req-1', undefined, '获取群组列表失败')
    );
    state = reducer(state, fetchGroupInvitations.pending('req-2'));

    expect(state.groupsStatus).toBe('failed');
    expect(state.invitationsStatus).toBe('loading');
    expect(state.isLoading).toBe(false);
    expect(state.error).toBeNull();

    state = reducer(
      state,
      fetchGroupInvitations.rejected(null, 'req-2', undefined, '获取群组邀请失败')
    );

    expect(state.groupsStatus).toBe('failed');
    expect(state.invitationsStatus).toBe('failed');
    expect(selectGroupInvitationsStatus({groups: state})).toBe('failed');
    expect(selectGroupInvitationsError({groups: state})).toBe('获取群组邀请失败');
    expect(state.error).toBeNull();
  });

  test('邀请成功后清理自身错误，群组列表错误保持原样', () => {
    let state = reducer(
      initialState(),
      fetchGroups.rejected(null, 'req-1', undefined, '获取群组列表失败')
    );
    state = reducer(
      state,
      fetchGroupInvitations.rejected(null, 'req-2', undefined, '获取群组邀请失败')
    );
    state = reducer(
      state,
      fetchGroupInvitations.fulfilled([{id: 'invite-1'}], 'req-2')
    );

    expect(state.invitationsStatus).toBe('succeeded');
    expect(state.invitationsError).toBeNull();
    expect(state.invitations).toHaveLength(1);
    expect(state.groupsStatus).toBe('failed');
    expect(state.groupsError).toBe('获取群组列表失败');
  });
});

describe('群组详情/成员状态隔离', () => {
  test('详情请求不写共享加载槽，也不影响列表与成员状态', () => {
    const initial = initialState();
    expect(initial.detailStatus).toBe('idle');
    expect(initial.membersStatus).toBe('idle');

    let state = reducer(initial, fetchGroupDetail.pending('detail-1'));
    expect(state.detailStatus).toBe('loading');
    expect(state.groupsStatus).toBe('idle');
    expect(state.membersStatus).toBe('idle');
    expect(state.isLoading).toBe(false);

    state = reducer(
      state,
      fetchGroupDetail.rejected(null, 'detail-1', undefined, '获取群组详情失败')
    );
    expect(state.detailStatus).toBe('failed');
    expect(selectGroupDetailStatus({groups: state})).toBe('failed');
    expect(selectGroupDetailError({groups: state})).toBe('获取群组详情失败');
    expect(state.error).toBeNull();
  });

  test('成员请求不覆盖详情状态，成功后只清理自身错误', () => {
    let state = reducer(
      initialState(),
      fetchGroupDetail.rejected(null, 'detail-1', undefined, '获取群组详情失败')
    );
    state = reducer(state, fetchGroupMembers.pending('members-1'));

    expect(state.detailStatus).toBe('failed');
    expect(state.membersStatus).toBe('loading');
    expect(state.isLoading).toBe(false);
    expect(state.error).toBeNull();

    state = reducer(
      state,
      fetchGroupMembers.rejected(null, 'members-1', undefined, '获取群组成员失败')
    );
    expect(state.membersStatus).toBe('failed');
    expect(selectGroupMembersStatus({groups: state})).toBe('failed');
    expect(selectGroupMembersError({groups: state})).toBe('获取群组成员失败');
    expect(state.detailStatus).toBe('failed');
    expect(state.detailError).toBe('获取群组详情失败');

    state = reducer(
      state,
      fetchGroupMembers.fulfilled({groupId: 'g-1', members: [{id: 'm-1'}]}, 'members-1')
    );
    expect(state.membersStatus).toBe('succeeded');
    expect(state.membersError).toBeNull();
    expect(state.members).toHaveLength(1);
    expect(state.detailStatus).toBe('failed');
  });
});

describe('群组创建/加入提交状态隔离', () => {
  test('创建请求只更新 createStatus，不写共享槽也不影响加入状态', () => {
    const initial = initialState();
    expect(initial.createStatus).toBe('idle');
    expect(initial.joinStatus).toBe('idle');

    let state = reducer(initial, createGroup.pending('create-1'));
    expect(state.createStatus).toBe('loading');
    expect(state.isLoading).toBe(false);
    expect(state.joinStatus).toBe('idle');

    state = reducer(
      state,
      createGroup.rejected(null, 'create-1', {name: '新群组'}, '创建群组失败')
    );
    expect(state.createStatus).toBe('failed');
    expect(selectGroupCreateStatus({groups: state})).toBe('failed');
    expect(selectGroupCreateError({groups: state})).toBe('创建群组失败');
    expect(state.error).toBeNull();
    expect(state.joinStatus).toBe('idle');
  });

  test('加入失败不覆盖创建错误，清理动作各自复位', () => {
    let state = reducer(
      initialState(),
      createGroup.rejected(null, 'create-1', undefined, '创建群组失败')
    );
    state = reducer(state, joinGroupByCode.pending('join-1'));

    expect(state.createStatus).toBe('failed');
    expect(state.joinStatus).toBe('loading');
    expect(state.isLoading).toBe(false);

    state = reducer(
      state,
      joinGroupByCode.rejected(null, 'join-1', '1234', '加入群组失败')
    );
    expect(state.joinStatus).toBe('failed');
    expect(selectGroupJoinStatus({groups: state})).toBe('failed');
    expect(selectGroupJoinError({groups: state})).toBe('加入群组失败');
    expect(state.createStatus).toBe('failed');
    expect(state.createError).toBe('创建群组失败');

    state = reducer(state, clearJoinError());
    expect(state.joinStatus).toBe('idle');
    expect(state.joinError).toBeNull();
    expect(state.createStatus).toBe('failed');

    state = reducer(state, clearCreateError());
    expect(state.createStatus).toBe('idle');
    expect(state.createError).toBeNull();
  });
});
