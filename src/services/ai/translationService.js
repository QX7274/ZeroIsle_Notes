/**
 * 翻译服务
 * 提供文本翻译功能
 */
import apiClient from '../api/apiClient';
import { unwrapResponse } from '../api/unwrapResponse';
import analyticsService from '../analytics/analyticsService';

/**
 * 支持的语言列表
 */
export const SUPPORTED_LANGUAGES = {
  'zh-CN': '中文(简体)',
  'zh-TW': '中文(繁体)',
  'en': '英语',
  'ja': '日语',
  'ko': '韩语',
  'fr': '法语',
  'de': '德语',
  'es': '西班牙语',
  'it': '意大利语',
  'ru': '俄语',
  'pt': '葡萄牙语',
  'ar': '阿拉伯语',
  'hi': '印地语',
  'th': '泰语',
  'vi': '越南语',
};

/**
 * 翻译服务
 */
class TranslationService {
  /**
   * 翻译文本
   * @param {string} text - 要翻译的文本
   * @param {string} targetLang - 目标语言代码
   * @param {string} sourceLang - 源语言代码（可选，自动检测）
   * @returns {Promise<string>} - 翻译后的文本
   */
  async translateText(text, targetLang, sourceLang = 'auto') {
    try {
      // 后端契约：POST /ai-assistant/translate/ 读取 text / source_lang / target_lang
      const response = await apiClient.post('/ai-assistant/translate/', {
        text,
        target_lang: targetLang,
        source_lang: sourceLang,
      });

      analyticsService.trackEvent('translate_text', {
        textLength: text.length,
        sourceLang,
        targetLang,
      });

      return unwrapResponse(response).translated_text;
    } catch (error) {
      console.error('翻译文本失败:', error);
      analyticsService.trackError(error, { action: 'translate_text' });
      throw error;
    }
  }

  /**
   * 检测语言
   * 后端暂无对应端点（原 `/ai/detect-language` 不存在），不做假接口调用。
   * @param {string} text - 要检测的文本
   * @returns {Promise<string>} - 检测到的语言代码
   */
  async detectLanguage(text) {
    const error = new Error(
      '后端暂不支持语言检测（见 docs/API契约缺陷池.md）',
    );
    analyticsService.trackError(error, {
      action: 'detect_language',
      textLength: typeof text === 'string' ? text.length : 0,
    });
    throw error;
  }

  /**
   * 获取支持的语言列表
   * @returns {Object} - 语言代码到语言名称的映射
   */
  getSupportedLanguages() {
    return SUPPORTED_LANGUAGES;
  }
}

export default new TranslationService();
