/**
 * AUD-C-002 / AUD-C-003 / AUD-C-006 回归：
 * - 搜索栏回调签名是 (results, query, options)，直接传 setSearchQuery
 *   会把结果数组当关键词，后续 toLowerCase 抛 TypeError；
 * - updateKnowledgeBase thunk 解构 {id, kbData}，旧写法 {...kbData} 会 PUT 空体；
 * - 知识分析页在请求完成前 nodes 必为空，空态必须等 hasLoaded 后才展示。
 */
const fs = require('fs');
const path = require('path');

const read = (...parts) =>
  fs.readFileSync(path.join(__dirname, '..', ...parts), 'utf8');

describe('knowledge base P0 fixes', () => {
  test('AUD-C-002: 知识库列表搜索只取 query 字符串', () => {
    const source = read('KnowledgeBaseListScreen.js');
    expect(source).toContain('onSearch={(_, query) => setSearchQuery(query || \'\')}');
    expect(source).not.toContain('onSearch={setSearchQuery}');
  });

  test('AUD-C-002: 知识库内容 Tab 搜索只取 query 字符串', () => {
    const source = read('ContentTab.js');
    expect(source).toContain('onSearch={(_, query) => setSearchQuery(query || \'\')}');
    expect(source).not.toContain('onSearch={setSearchQuery}');
  });

  test('AUD-C-003: 编辑知识库按 {id, kbData} 传参', () => {
    const source = read('KnowledgeBaseEditScreen.js');
    expect(source).toContain('updateKnowledgeBase({ id: kbId, kbData })');
    expect(source).not.toContain('updateKnowledgeBase({ id: kbId, ...kbData })');
  });

  test('AUD-C-006: 分析页空态等待请求结束', () => {
    const source = read('KnowledgeAnalysisScreen.js');
    expect(source).toContain('hasLoadedGraph');
    expect(source).toContain('if (hasLoadedGraph && (!nodes || nodes.length === 0))');
    expect(source).toContain('setHasLoadedGraph(true)');
  });
});
