/**
 * 知识库问答状态机：加载、成功、失败与重试去重。
 */
import reducer, {
  askKnowledgeBase,
  clearConversation,
} from '../knowledgeBaseSlice';

const askArg = { id: 'kb-1', queryData: { query: '什么是知识图谱？', snippets: [] } };

const reduce = (state, action) => reducer(state, action);

describe('knowledgeBaseSlice 问答状态', () => {
  test('pending 进入 loading 并写入提问', () => {
    const state = reduce(undefined, askKnowledgeBase.pending('req-1', askArg));

    expect(state.qaStatus).toBe('loading');
    expect(state.qaError).toBeNull();
    expect(state.conversation).toEqual([
      { role: 'user', content: '什么是知识图谱？' },
    ]);
  });

  test('重复 pending 同一问题时不重复写入', () => {
    const first = reduce(undefined, askKnowledgeBase.pending('req-1', askArg));
    const retry = reduce(first, askKnowledgeBase.pending('req-2', askArg));

    expect(retry.qaStatus).toBe('loading');
    expect(retry.conversation).toHaveLength(1);
  });

  test('fulfilled 追加回答并标记 succeeded', () => {
    const pending = reduce(undefined, askKnowledgeBase.pending('req-1', askArg));
    const state = reduce(
      pending,
      askKnowledgeBase.fulfilled(
        { response: { answer: '知识图谱是……', citations: [] } },
        'req-1',
        askArg,
      ),
    );

    expect(state.qaStatus).toBe('succeeded');
    expect(state.conversation[1]).toMatchObject({
      role: 'assistant',
      content: '知识图谱是……',
    });
  });

  test('rejected 记录失败与错误载荷，供页面显示重试', () => {
    const pending = reduce(undefined, askKnowledgeBase.pending('req-1', askArg));
    const state = reduce(
      pending,
      askKnowledgeBase.rejected(
        new Error('问答失败'),
        'req-1',
        askArg,
        { success: false, message: '知识库问答失败' },
      ),
    );

    expect(state.qaStatus).toBe('failed');
    expect(state.qaError).toEqual({ success: false, message: '知识库问答失败' });
    expect(state.conversation).toHaveLength(1);
  });

  test('clearConversation 同时重置问答状态', () => {
    const failed = reduce(
      reduce(undefined, askKnowledgeBase.pending('req-1', askArg)),
      askKnowledgeBase.rejected(new Error('x'), 'req-1', askArg, {
        message: '失败',
      }),
    );
    const state = reduce(failed, clearConversation());

    expect(state.conversation).toEqual([]);
    expect(state.qaStatus).toBe('idle');
    expect(state.qaError).toBeNull();
  });
});
