/**
 * Wave 4 批次 13 契约：共用 SearchResults 接入四态与重试。
 *
 * - 加载/失败/空态统一走 ScreenState，失败不再只显示文案；
 * - 搜索页与社区搜索页重试时重跑最近一次关键词，社区范围不丢失。
 */
const fs = require('fs');
const path = require('path');

const read = relativePath =>
  fs.readFileSync(path.resolve(__dirname, relativePath), 'utf8');

describe('SearchResults 四态与重试（UX-01）', () => {
  test('共用结果组件使用 ScreenState 并暴露 onRetry', () => {
    const source = read('../components/search/SearchResults.js');
    expect(source).toContain('scope="search.results"');
    expect(source).toContain('onRetry={onRetry}');
    expect(source).toContain('resolveStateMessage(error)');
    expect(source).not.toContain('networkErrorService');
    expect(source).not.toContain('ActivityIndicator');
  });

  test('搜索页记录最近一次搜索并接入重试', () => {
    const source = read('../screens/search/SearchScreen.js');
    expect(source).toContain('lastSearchRef');
    expect(source).toContain('onRetry={handleRetry}');
    expect(source).toContain('dispatch(search(lastSearchRef.current))');
  });

  test('社区搜索重试仍限定社区范围', () => {
    const source = read('../screens/community/CommunitySearchScreen.js');
    expect(source).toContain('lastQueryRef');
    expect(source).toContain('onRetry={handleRetry}');
    expect(source).toContain("scope: 'community'");
  });
});
