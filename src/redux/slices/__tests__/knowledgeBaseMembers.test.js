/**
 * 知识库成员状态：列表加载、添加、改角色、移除与失败可见。
 *
 * 成员数据只来自 /members/ 端点（详情序列化器不含 members），
 * 因此 reducer 必须把结果写回 currentKnowledgeBase 并同步 memberCount。
 */
import reducer, {
  fetchKnowledgeBaseDetails,
  fetchKnowledgeBaseMembers,
  addKnowledgeBaseMember,
  updateKnowledgeBaseMemberRole,
  removeKnowledgeBaseMember,
} from '../knowledgeBaseSlice';

const kbArg = 'kb-1';
const detailArg = 'kb-1';
const detailPayload = {id: 'kb-1', name: '团队库', memberCount: 0};

const members = [
  {id: 'user-1', username: 'alice', email: 'alice@example.com', role: 'editor'},
  {id: 'user-2', username: 'bob', email: 'bob@example.com', role: 'viewer'},
];

const withDetail = () =>
  reducer(
    undefined,
    fetchKnowledgeBaseDetails.fulfilled(detailPayload, 'detail-req', detailArg),
  );

describe('knowledgeBaseSlice 成员管理', () => {
  test('fetch 成员成功写回 currentKnowledgeBase 并同步 memberCount', () => {
    const pending = reducer(
      withDetail(),
      fetchKnowledgeBaseMembers.pending('members-req', kbArg),
    );
    expect(pending.membersStatus).toBe('loading');
    expect(pending.membersError).toBeNull();

    const state = reducer(
      pending,
      fetchKnowledgeBaseMembers.fulfilled(members, 'members-req', kbArg),
    );

    expect(state.membersStatus).toBe('succeeded');
    expect(state.currentKnowledgeBase.members).toEqual(members);
    expect(state.currentKnowledgeBase.memberCount).toBe(2);
    expect(state.currentKnowledgeBase.member_count).toBe(2);
  });

  test('fetch 成员失败保留错误供页面重试', () => {
    const failure = {success: false, message: '获取知识库成员失败'};
    const state = reducer(
      withDetail(),
      fetchKnowledgeBaseMembers.rejected(new Error('network'), 'members-req', kbArg, failure),
    );

    expect(state.membersStatus).toBe('failed');
    expect(state.membersError).toEqual(failure);
    expect(state.currentKnowledgeBase.members).toBeUndefined();
  });

  test('添加成员用服务端返回的列表替换本地成员', () => {
    const addArg = {kbId: kbArg, memberData: {username: 'bob', role: 'viewer'}};
    const pending = reducer(
      withDetail(),
      addKnowledgeBaseMember.pending('add-req', addArg),
    );
    expect(pending.memberActionStatus).toBe('loading');

    const state = reducer(
      pending,
      addKnowledgeBaseMember.fulfilled(members, 'add-req', addArg),
    );

    expect(state.memberActionStatus).toBe('succeeded');
    expect(state.currentKnowledgeBase.members).toHaveLength(2);
    expect(state.currentKnowledgeBase.memberCount).toBe(2);
  });

  test('添加成员失败记录可见错误', () => {
    const addArg = {kbId: kbArg, memberData: {username: 'nobody'}};
    const failure = {success: false, message: '指定的用户不存在'};
    const state = reducer(
      withDetail(),
      addKnowledgeBaseMember.rejected(new Error('404'), 'add-req', addArg, failure),
    );

    expect(state.memberActionStatus).toBe('failed');
    expect(state.memberActionError).toEqual(failure);
  });

  test('更新成员角色写回服务端列表', () => {
    const initial = reducer(
      withDetail(),
      fetchKnowledgeBaseMembers.fulfilled(members, 'members-req', kbArg),
    );
    const updateArg = {kbId: kbArg, userId: 'user-2', role: 'admin'};
    const updated = [
      members[0],
      {...members[1], role: 'admin'},
    ];

    const state = reducer(
      initial,
      updateKnowledgeBaseMemberRole.fulfilled(updated, 'role-req', updateArg),
    );

    expect(state.currentKnowledgeBase.members[1].role).toBe('admin');
  });

  test('移除成员成功后过滤列表并同步 memberCount', () => {
    const initial = reducer(
      withDetail(),
      fetchKnowledgeBaseMembers.fulfilled(members, 'members-req', kbArg),
    );
    const removeArg = {kbId: kbArg, userId: 'user-2'};

    const state = reducer(
      initial,
      removeKnowledgeBaseMember.fulfilled('user-2', 'remove-req', removeArg),
    );

    expect(state.currentKnowledgeBase.members).toEqual([members[0]]);
    expect(state.currentKnowledgeBase.memberCount).toBe(1);
    expect(state.memberActionStatus).toBe('succeeded');
  });

  test('移除成员失败保留原列表并暴露错误', () => {
    const initial = reducer(
      withDetail(),
      fetchKnowledgeBaseMembers.fulfilled(members, 'members-req', kbArg),
    );
    const removeArg = {kbId: kbArg, userId: 'user-2'};
    const failure = {success: false, message: '不能移除知识库所有者'};

    const state = reducer(
      initial,
      removeKnowledgeBaseMember.rejected(new Error('400'), 'remove-req', removeArg, failure),
    );

    expect(state.currentKnowledgeBase.members).toEqual(members);
    expect(state.memberActionStatus).toBe('failed');
    expect(state.memberActionError).toEqual(failure);
  });

  test('成员请求返回时已切换到其他知识库，不把旧库成员写入新库', () => {
    const otherDetail = {id: 'kb-2', name: '另一个库', memberCount: 0};
    const switched = reducer(
      undefined,
      fetchKnowledgeBaseDetails.fulfilled(otherDetail, 'detail-2', 'kb-2'),
    );

    const state = reducer(
      switched,
      fetchKnowledgeBaseMembers.fulfilled(members, 'members-req', kbArg),
    );

    expect(state.currentKnowledgeBase.id).toBe('kb-2');
    expect(state.currentKnowledgeBase.members).toBeUndefined();
    expect(state.currentKnowledgeBase.memberCount).toBe(0);
  });

  test('切换知识库详情时成员状态重置为 idle，设置页会重新拉取', () => {
    const initial = reducer(
      withDetail(),
      fetchKnowledgeBaseMembers.fulfilled(members, 'members-req', kbArg),
    );

    const state = reducer(
      initial,
      fetchKnowledgeBaseDetails.pending('detail-2', 'kb-2'),
    );

    expect(state.currentKnowledgeBase).toBeNull();
    expect(state.membersStatus).toBe('idle');
    expect(state.membersError).toBeNull();
    expect(state.memberActionStatus).toBe('idle');
  });
});
