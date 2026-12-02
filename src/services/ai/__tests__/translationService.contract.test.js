/**
 * translationService 后端契约测试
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
const analyticsService = require('../../analytics/analyticsService').default;
const translationService = require('../translationService').default;

describe('translationService contract', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  test('translateText posts to /ai-assistant/translate/ with backend field names', async () => {
    apiClient.post.mockResolvedValue({ data: { translated_text: '你好世界' } });

    await expect(
      translationService.translateText('hello world', 'zh-CN'),
    ).resolves.toBe('你好世界');

    expect(apiClient.post).toHaveBeenCalledTimes(1);
    expect(apiClient.post).toHaveBeenCalledWith('/ai-assistant/translate/', {
      text: 'hello world',
      target_lang: 'zh-CN',
      source_lang: 'auto',
    });
    expect(analyticsService.trackEvent).toHaveBeenCalledWith(
      'translate_text',
      expect.objectContaining({ targetLang: 'zh-CN', sourceLang: 'auto' }),
    );
  });

  test('translateText forwards an explicit source language', async () => {
    apiClient.post.mockResolvedValue({ data: { translated_text: 'Hello' } });

    await translationService.translateText('你好', 'en', 'zh-CN');

    expect(apiClient.post).toHaveBeenCalledWith('/ai-assistant/translate/', {
      text: '你好',
      target_lang: 'en',
      source_lang: 'zh-CN',
    });
  });

  test('detectLanguage throws a clear unsupported error without calling the API', async () => {
    await expect(translationService.detectLanguage('hello')).rejects.toThrow(
      '后端暂不支持语言检测（见 docs/API契约缺陷池.md）',
    );
    expect(apiClient.post).not.toHaveBeenCalled();
  });
});
