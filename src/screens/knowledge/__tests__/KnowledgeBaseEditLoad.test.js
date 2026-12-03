/**
 * 从列表直接进入编辑页时 Redux 里没有该知识库，旧代码只挂了 TODO，
 * 表单空白且保存会被“请输入名称”拦住。这里锁住按 kbId 补拉的行为。
 */
const fs = require('fs');
const path = require('path');

const source = fs.readFileSync(
  path.join(__dirname, '..', 'KnowledgeBaseEditScreen.js'),
  'utf8'
);

describe('KnowledgeBaseEdit loading', () => {
  test('fetches details when the current knowledge base is missing', () => {
    expect(source).toContain('fetchKnowledgeBaseDetails');
    expect(source).toContain('dispatch(fetchKnowledgeBaseDetails(kbId))');
  });

  test('does not leave a TODO placeholder', () => {
    expect(source).not.toContain('TODO: 加载现有知识库数据');
  });
});
