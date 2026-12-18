/**
 * Wave 4 批次 20 契约：群组创建/加入提交状态隔离。
 *
 * - 创建与加入各自维护 status/error，不再共用切片单槽；
 * - 两个表单只读取自己的状态，进入/离开时复位自己的错误；
 * - 网络错误也通过页内错误展示，不再被全局提示吞掉。
 */
const fs = require('fs');
const path = require('path');

const read = relativePath =>
  fs.readFileSync(path.resolve(__dirname, relativePath), 'utf8');

describe('群组创建/加入提交状态（UX-01）', () => {
  test('切片为创建与加入维护独立状态和清理动作', () => {
    const source = read('../redux/slices/groupsSlice.js');
    expect(source).toContain("createStatus: 'idle'");
    expect(source).toContain('createError: null');
    expect(source).toContain("joinStatus: 'idle'");
    expect(source).toContain('joinError: null');
    expect(source).toContain('state.createStatus = \'loading\'');
    expect(source).toContain('state.joinStatus = \'loading\'');
    expect(source).toContain('selectGroupCreateStatus');
    expect(source).toContain('selectGroupJoinStatus');
    expect(source).toContain('selectGroupCreateError = (state) => getGroupErrorMessage');
    expect(source).toContain('selectGroupJoinError = (state) => getGroupErrorMessage');
  });

  test('创建表单读取自身状态，不再使用共享加载槽或本地 submitting', () => {
    const source = read('../components/groups/CreateGroup.js');
    expect(source).toContain('selectGroupCreateStatus');
    expect(source).toContain('selectGroupCreateError');
    expect(source).toContain('clearCreateError');
    expect(source).toContain("const submitBusy = createStatus === 'loading'");
    expect(source).not.toContain('selectGroupsLoading');
    expect(source).not.toContain('selectGroupsError');
    expect(source).not.toContain('isSubmitting');
  });

  test('加入表单读取自身状态，失败页内可见且不再触发全局网络提示', () => {
    const source = read('../components/groups/JoinGroup.js');
    expect(source).toContain('selectGroupJoinStatus');
    expect(source).toContain('selectGroupJoinError');
    expect(source).toContain('clearJoinError');
    expect(source).toContain("const joinBusy = joinStatus === 'loading'");
    expect(source).not.toContain('selectGroupsLoading');
    expect(source).not.toContain('selectGroupsError');
    expect(source).not.toContain('networkErrorService');
    expect(source).not.toContain('isSubmitting');
  });
});
