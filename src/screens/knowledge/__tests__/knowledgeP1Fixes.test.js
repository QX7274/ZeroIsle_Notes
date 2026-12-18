/**
 * AUD-C-005 / AUD-C-007 回归：
 * - EdgeEdit 不再导入不存在的 thunk，改为调用真实 API，且图谱边菜单有入口；
 * - 知识库详情失败态必须在骨架/空态之前判断。
 */
const fs = require('fs');
const path = require('path');

const read = (...parts) => fs.readFileSync(path.join(__dirname, '..', ...parts), 'utf8');

describe('knowledge P1 fixes (AUD-C-005 / AUD-C-007)', () => {
  test('AUD-C-005: EdgeEdit 使用真实 API，不再 dispatch 不存在的 thunk', () => {
    const edgeSource = read('EdgeEditScreen.js');
    expect(edgeSource).toContain(
      "import knowledgeGraphApi from '../../services/api/knowledgeGraphApi'"
    );
    expect(edgeSource).not.toContain('fetchEdgeById');
    expect(edgeSource).not.toContain('updateEdge({ id: edgeId');
    expect(edgeSource).not.toContain('dispatch(getAllNodes())');
    expect(edgeSource).toContain('knowledgeGraphApi.getEdgeById(edgeId)');
  });

  test('AUD-C-005: 图谱边菜单暴露编辑入口', () => {
    const graphSource = read('KnowledgeGraphScreen.js');
    expect(graphSource).toContain("onEditEdge={edge => navigation.navigate('EdgeEdit'");

    const vizSource = read('..', '..', 'components', 'knowledge', 'GraphVisualization.js');
    expect(vizSource).toContain('onEditEdge');
    expect(vizSource).toContain('action.knowledgeGraph.editEdge');
  });

  test('AUD-C-007: 详情失败态在加载/空态之前判断', () => {
    const detailSource = read('KnowledgeBaseDetailScreen.js');
    const failedIndex = detailSource.indexOf("status === 'failed'");
    const loadingIndex = detailSource.indexOf("status === 'loading'");
    expect(failedIndex).toBeGreaterThan(-1);
    expect(loadingIndex).toBeGreaterThan(-1);
    expect(failedIndex).toBeLessThan(loadingIndex);
  });
});
