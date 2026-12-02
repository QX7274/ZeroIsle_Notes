/**
 * textAnalysis 后端契约测试
 * 断言实际请求的 URL 与 body 字段与 backend/ai_assistant 路由一致。
 */
jest.mock('../../api/apiClient', () => ({
  __esModule: true,
  default: {
    post: jest.fn(),
  },
}));

jest.mock('../../analytics/analyticsService', () => ({
  __esModule: true,
  default: {
    trackEvent: jest.fn(),
    trackError: jest.fn(),
  },
}));

const apiClient = require('../../api/apiClient').default;
const textAnalysis = require('../textAnalysis').default;

describe('textAnalysis contract', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  test('extractKeywords maps to /ai-assistant/process/ with tool=extract_keywords', async () => {
    apiClient.post.mockResolvedValue({
      data: { result: '项目, 计划，测试、研发' },
    });

    await expect(textAnalysis.extractKeywords('项目计划测试研发', 3)).resolves.toEqual([
      '项目',
      '计划',
      '测试',
    ]);

    expect(apiClient.post).toHaveBeenCalledWith('/ai-assistant/process/', {
      tool: 'extract_keywords',
      text: '项目计划测试研发',
    });
  });

  test('generateSummary posts to /ai-assistant/summarize/ and reads result', async () => {
    apiClient.post.mockResolvedValue({ data: { result: '这是一段摘要' } });

    await expect(textAnalysis.generateSummary('很长的文本', 100)).resolves.toBe(
      '这是一段摘要',
    );

    expect(apiClient.post).toHaveBeenCalledWith('/ai-assistant/summarize/', {
      text: '很长的文本',
    });
  });

  test('generateSummary truncates to maxLength client-side', async () => {
    apiClient.post.mockResolvedValue({ data: { result: 'abcdef' } });

    await expect(textAnalysis.generateSummary('abcdef-long', 3)).resolves.toBe(
      'abc',
    );
  });

  test('analyzeSentiment posts to /ai-assistant/analyze-sentiment/', async () => {
    const payload = { result: 'positive', score: 0.92 };
    apiClient.post.mockResolvedValue({ data: payload });

    await expect(textAnalysis.analyzeSentiment('今天很开心')).resolves.toEqual(
      payload,
    );

    expect(apiClient.post).toHaveBeenCalledWith(
      '/ai-assistant/analyze-sentiment/',
      { text: '今天很开心' },
    );
  });

  test('classifyText maps to /ai-assistant/process/ with tool=classify_text', async () => {
    const payload = { result: '科技', reason: '涉及技术内容' };
    apiClient.post.mockResolvedValue({ data: payload });

    await expect(
      textAnalysis.classifyText('新的芯片发布', ['科技', '财经']),
    ).resolves.toEqual(payload);

    expect(apiClient.post).toHaveBeenCalledWith('/ai-assistant/process/', {
      tool: 'classify_text',
      text: '新的芯片发布',
    });
  });

  test('recognizeEntities throws a clear unsupported error without calling the API', async () => {
    await expect(
      textAnalysis.recognizeEntities('张三在北京工作'),
    ).rejects.toThrow('后端暂不支持实体识别（见 docs/API契约缺陷池.md）');
    expect(apiClient.post).not.toHaveBeenCalled();
  });
});
