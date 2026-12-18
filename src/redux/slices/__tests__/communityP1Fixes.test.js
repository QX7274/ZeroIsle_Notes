/**
 * Wave 3 E 域 P1 静态契约：
 * E-001 活动流显式不可用；E-002 附件字段对齐；E-003 社区分类/标签独立数据源；
 * E-005 群组列表失败必须 reject；E-006 创建群组不得伪造本地成功；
 * E-007 群主可解散；E-010 个人动态仅离线回退。
 */
const fs = require('fs');
const path = require('path');

const read = relativePath =>
  fs.readFileSync(path.resolve(__dirname, relativePath), 'utf8');

describe('E 域 P1 修复契约', () => {
  const communitySlice = read('../communitySlice.js');
  const personalActivitySlice = read('../personalActivitySlice.js');
  const groupsSlice = read('../groupsSlice.js');
  const communityScreen = read('../../../screens/community/CommunityScreen.js');
  const activityScreen = read('../../../screens/community/ActivityScreen.js');
  const createPostScreen = read('../../../screens/community/CreatePostScreen.js');
  const createGroup = read('../../../components/groups/CreateGroup.js');
  const groupDetail = read('../../../components/groups/GroupDetail.js');

  test('AUD-E-001：活动流页面区分「暂未开放」与空态，入口已下线', () => {
    expect(activityScreen).toContain('活动动态暂未开放');
    expect(activityScreen).toContain('state.community.activity.unsupported');
    expect(communityScreen).not.toContain('testID="action.community.activity"');
  });

  test('AUD-E-002：发帖附件使用 attachment_count/attachments_meta/file_<i>', () => {
    expect(communitySlice).toContain("formData.append('attachment_count'");
    expect(communitySlice).toContain("formData.append(\n            'attachments_meta'");
    expect(communitySlice).toContain('formData.append(`file_${index}`');
    expect(communitySlice).not.toContain('formData.append(`attachment_');
  });

  test('AUD-E-003：发帖与列表分类改用 community 数据源', () => {
    expect(createPostScreen).toContain('fetchCommunityCategories');
    expect(createPostScreen).toContain('selectCommunityCategories');
    expect(createPostScreen).not.toContain("from '../../redux/slices/notesSlice'");
    expect(communityScreen).toContain('selectCommunityCategories');
    expect(communityScreen).not.toContain('CATEGORY_OPTIONS');
  });

  test('AUD-E-005：群组列表网络失败不再返回空数组', () => {
    const fetchGroupsBlock = groupsSlice.slice(
      groupsSlice.indexOf("'groups/fetchGroups'"),
      groupsSlice.indexOf("'groups/fetchGroupDetail'"),
    );
    expect(fetchGroupsBlock).toContain('rejectWithValue');
    expect(fetchGroupsBlock).not.toContain('return [];');
  });

  test('AUD-E-006：创建群组失败不再构造 local_only 伪群组', () => {
    expect(createGroup).not.toContain('local_only: true');
    expect(createGroup).not.toContain('upsertLocalGroup');
    expect(createGroup).not.toContain('buildLocalGroupFallback');
  });

  test('AUD-E-007：群主显示解散入口，非群主才显示离开', () => {
    expect(groupDetail).toContain('is_creator');
    expect(groupDetail).toContain('action.group.menu.dissolveGroup');
    expect(groupDetail).toContain('handleDissolveGroup');
    expect(groupDetail).toContain('action.group.confirmDissolve');
  });

  test('AUD-E-010：个人动态只在网络错误时回退本地', () => {
    expect(personalActivitySlice).toContain('networkErrorService.isNetworkError(error)');
    expect(personalActivitySlice).toContain("return rejectWithValue(error.message || '获取个人动态失败')");
  });
});
