/**
 * 知识库内容页跳节点详情时曾传 { id }，详情页只读 { nodeId }，
 * 导致永远显示“未找到节点数据”。这里锁住两种参数都可用、且能按 id 补拉。
 */
const fs = require('fs');
const path = require('path');

const detailSource = fs.readFileSync(
  path.join(__dirname, '..', 'NodeDetailScreen.js'),
  'utf8'
);
const contentSource = fs.readFileSync(
  path.join(__dirname, '..', 'ContentTab.js'),
  'utf8'
);

describe('NodeDetail route params', () => {
  test('accepts both nodeId and legacy id params', () => {
    expect(detailSource).toContain('nodeId: routeNodeId');
    expect(detailSource).toContain('id: legacyNodeId');
    expect(detailSource).toContain('routeNodeId || legacyNodeId');
  });

  test('content tab passes nodeId', () => {
    expect(contentSource).toContain("navigate('NodeDetail', { nodeId: node.id");
  });

  test('fetches the node when it is not in redux yet', () => {
    expect(detailSource).toContain('getNodeById(nodeId)');
  });
});
