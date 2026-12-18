/**
 * Wave 4 批次 16 契约：社区个人主页四态与可重试降级。
 *
 * - 加载与缺少用户标识时使用 ScreenState；
 * - 全部请求失败与部分失败分开提示，失败卡片提供重试。
 */
const fs = require('fs');
const path = require('path');

const read = relativePath =>
  fs.readFileSync(path.resolve(__dirname, relativePath), 'utf8');

describe('社区个人主页四态（UX-01）', () => {
  test('加载与不可用状态使用 ScreenState', () => {
    const source = read('../screens/community/UserProfileScreen.js');
    expect(source).toContain('scope="community.userProfile"');
    expect(source).toContain('title="个人主页暂不可用"');
    expect(source).toContain('loadingText="正在整理个人主页资料..."');
  });

  test('整页失败与部分降级分开，并可在卡片内重试', () => {
    const source = read('../screens/community/UserProfileScreen.js');
    expect(source).toContain('failedCount === 3');
    expect(source).toContain('title: \'个人主页加载失败\'');
    expect(source).toContain('title: \'部分资料已降级展示\'');
    expect(source).toContain('retryable: true');
    expect(source).toContain('action.community.userProfile.retry');
    expect(source).toContain('onPress={handleRefresh}');
  });
});
