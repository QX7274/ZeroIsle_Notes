/**
 * Wave 4 批次 9 契约：知识库四态接入。
 *
 * - 错误态不得复用空态；失败必须可重试；
 * - QA 失败/加载必须有状态，不能静默或永远转圈；
 * - 分析失败不能无限 loading。
 */
const fs = require('fs');
const path = require('path');

const read = relativePath =>
  fs.readFileSync(path.resolve(__dirname, relativePath), 'utf8');

describe('知识库四态接入（AUD-C-012 / UX-01）', () => {
  test('统一四态组件提供状态 testID 与重试约定', () => {
    const screenState = read('../components/common/ScreenState.js');
    expect(screenState).toContain('state.${scope}.${status}');
    expect(screenState).toContain('action.${scope}.retry');
    expect(screenState).toContain('action.${scope}.emptyAction');
    expect(screenState).toContain('export const resolveStateMessage');
  });

  test('知识库列表失败时展示错误态而非空态，并可重试', () => {
    const source = read('../screens/knowledge/KnowledgeBaseListScreen.js');
    expect(source).toContain("status === 'failed'");
    expect(source).toContain('state.knowledgeBase.list.staleError');
    expect(source).toContain('action.knowledgeBase.list.retry');
    expect(source).toContain('onRetry={reloadKnowledgeBases}');
    expect(source).not.toContain(
      'ListEmptyComponent={<EmptyState message="还没有知识库',
    );
  });

  test('知识库内容失败时展示错误态，并给空态新建入口', () => {
    const source = read('../screens/knowledge/ContentTab.js');
    expect(source).toContain("nodesStatus === 'failed'");
    expect(source).toContain('onRetry={reloadNodes}');
    expect(source).toContain('state.knowledgeBase.content');
    expect(source).toContain('actionLabel="新建内容"');
  });

  test('分析失败不再无限转圈，提供错误重试', () => {
    const source = read('../screens/knowledge/AnalysisTab.js');
    expect(source).toContain("analysisStatus === 'failed'");
    expect(source).toContain('onRetry={reloadAnalysis}');
    expect(source).toContain('scope="kb.analysis"');
    expect(source).not.toContain(
      "if (analysisStatus === 'loading' || !analysis)",
    );
  });

  test('问答失败与加载均有状态，切片记录 qaStatus', () => {
    const tab = read('../screens/knowledge/QATab.js');
    const slice = read('../redux/slices/knowledgeBaseSlice.js');
    expect(tab).toContain("qaStatus === 'failed'");
    expect(tab).toContain('state.kb.qa.loading');
    expect(tab).toContain('onRetry={lastQueryRef.current ? retryLastQuestion : undefined}');
    expect(slice).toContain('qaStatus: \'idle\'');
    expect(slice).toContain('askKnowledgeBase.rejected');
    expect(slice).toContain('state.qaStatus = \'failed\'');
  });
});
