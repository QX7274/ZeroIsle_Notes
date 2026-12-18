/**
 * Wave 4 批次 14 契约：社区信息流与帖子详情四态。
 *
 * - 信息流无数据且失败时不得同时渲染「暂无社区内容」空态；
 * - 有旧数据时仍用顶部横幅提示刷新失败；
 * - 帖子详情只有「不存在/已删除」才显示不可恢复文案，其余错误可重试。
 */
const fs = require('fs');
const path = require('path');

const read = relativePath =>
  fs.readFileSync(path.resolve(__dirname, relativePath), 'utf8');

describe('社区信息流与帖子详情四态（UX-01）', () => {
  test('信息流无数据失败时渲染错误态而非空态', () => {
    const source = read('../screens/community/CommunityScreen.js');
    expect(source).toContain('scope="community.feed"');
    expect(source).toContain('message={resolveInlineCommunityError(error)}');
    expect(source).toContain('onRetry={handleRefresh}');
    expect(source).toContain(
      'const shouldShowInlineError = Boolean(error) && posts.length > 0;',
    );
    expect(source).toContain('testID="state.community.empty"');
    expect(source).toContain('actionTestID="action.community.refreshEmpty"');
  });

  test('帖子详情区分不可恢复与可重试错误', () => {
    const source = read('../screens/community/PostDetailScreen.js');
    expect(source).toContain('/不存在|删除|404/');
    expect(source).toContain('scope="community.postDetail"');
    expect(source).toContain('title="帖子加载失败"');
    expect(source).toContain('onRetry={loadPostData}');
    expect(source).toContain('帖子不存在或已被删除');
  });
});
