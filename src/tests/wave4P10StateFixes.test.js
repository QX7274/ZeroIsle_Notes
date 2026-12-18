/**
 * Wave 4 批次 10 契约：四态组件推广到搜索、思维导图、个人动态与提醒。
 *
 * - 加载失败不得复用空态；
 * - 非阻塞提示不得污染列表错误态；
 * - 搜索刷新回调不得在初始化前引用 applyFilters（TDZ）。
 */
const fs = require('fs');
const path = require('path');

const read = relativePath =>
  fs.readFileSync(path.resolve(__dirname, relativePath), 'utf8');

describe('四态组件推广批次（UX-01 / AUD-C-012）', () => {
  test('搜索结果页：错误态可重试，且 applyFilters 先于 handleRefresh 声明', () => {
    const source = read('../screens/search/SearchResultsScreen.js');
    expect(source).toContain('scope="searchResults"');
    expect(source).toContain('onRetry={handleRefresh}');
    expect(source).toContain('state.searchResults.state.');
    expect(source.indexOf('const applyFilters = useCallback')).toBeGreaterThan(-1);
    expect(source.indexOf('const handleRefresh = useCallback')).toBeGreaterThan(
      source.indexOf('const applyFilters = useCallback'),
    );
  });

  test('思维导图列表：加载错误与非阻塞提示分离', () => {
    const source = read('../screens/mind_map/MindMapScreen.js');
    expect(source).toContain('setInlineHint(message)');
    expect(source).toContain('scope="mindMap.list"');
    expect(source).toContain('onRetry={() => loadMindMaps(searchQuery)}');
    expect(source).toContain('state.mindMap.list.inlineHint');
    expect(source).not.toContain(
      'const notifyNonBlocking = (message) => {\n    setError(message);',
    );
  });

  test('思维导图模板：加载错误与非阻塞提示分离', () => {
    const source = read('../screens/mind_map/MindMapTemplateScreen.js');
    expect(source).toContain('setInlineHint(message)');
    expect(source).toContain('scope="mindMapTemplate.list"');
    expect(source).toContain('onRetry={loadTemplates}');
    expect(source).toContain('state.mindMapTemplate.list.inlineHint');
    expect(source).not.toContain(
      'const notifyNonBlocking = (message) => {\n    setError(message);',
    );
  });

  test('个人动态：切片 error 透传到列表并给重试', () => {
    const screen = read('../screens/personal_activity/PersonalActivityScreen.js');
    const list = read('../screens/personal_activity/components/ActivityList.js');
    expect(screen).toContain('const { activities, loading, error } = useSelector');
    expect(screen).toContain('error={error}');
    expect(screen).toContain('onRetry={loadInitialData}');
    expect(list).toContain('scope="personalActivity.list"');
    expect(list).toContain('onRetry={onRetry}');
  });

  test('提醒列表：listState=error 渲染错误态并可重试', () => {
    const source = read('../components/reminder/ReminderListView.js');
    expect(source).toContain("listState === 'error'");
    expect(source).toContain('scope="reminder.list"');
    expect(source).toContain('onRetry={loadRemindersData}');
    expect(source).toContain('setLoadError');
  });
});
