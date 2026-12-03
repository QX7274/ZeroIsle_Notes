/**
 * 文本分析服务
 * 提供文本分析相关功能，如关键词提取、摘要生成、情感分析等
 */
import apiClient from '../api/apiClient';
import { unwrapResponse } from '../api/unwrapResponse';
import analyticsService from '../analytics/analyticsService';

/**
 * 文本分析服务
 */
class TextAnalysisService {
  /**
   * 提取关键词
   * 映射到后端统一处理入口 POST /ai-assistant/process/（tool=extract_keywords）
   * @param {string} text - 要分析的文本
   * @param {number} limit - 返回的关键词数量
   * @returns {Promise<Array>} - 关键词数组
   */
  async extractKeywords(text, limit = 10) {
    try {
      const response = await apiClient.post('/ai-assistant/process/', {
        tool: 'extract_keywords',
        text,
      });

      const raw = unwrapResponse(response)?.result;
      const keywords = (Array.isArray(raw)
        ? raw
        : String(raw ?? '')
            .split(/[,，、\n]/)
            .map(item => item.trim())
            .filter(Boolean)
      ).slice(0, limit);

      analyticsService.trackEvent('extract_keywords', {
        textLength: text.length,
        keywordCount: keywords.length,
      });

      return keywords;
    } catch (error) {
      console.error('提取关键词失败:', error);
      analyticsService.trackError(error, { action: 'extract_keywords' });
      throw error;
    }
  }

  /**
   * 生成摘要
   * 后端契约：POST /ai-assistant/summarize/ 读取 text，返回 { result }
   * @param {string} text - 要分析的文本
   * @param {number} maxLength - 摘要最大长度
   * @returns {Promise<string>} - 生成的摘要
   */
  async generateSummary(text, maxLength = 200) {
    try {
      const response = await apiClient.post('/ai-assistant/summarize/', {
        text,
      });

      const payload = unwrapResponse(response);
      const raw = payload?.result ?? payload?.summary ?? '';
      const summary = typeof raw === 'string' ? raw : String(raw);
      const result =
        maxLength > 0 && summary.length > maxLength
          ? summary.slice(0, maxLength)
          : summary;

      analyticsService.trackEvent('generate_summary', {
        textLength: text.length,
        summaryLength: result.length,
      });

      return result;
    } catch (error) {
      console.error('生成摘要失败:', error);
      analyticsService.trackError(error, { action: 'generate_summary' });
      throw error;
    }
  }

  /**
   * 情感分析
   * 后端契约：POST /ai-assistant/analyze-sentiment/ 读取 text，返回分析结果对象
   * @param {string} text - 要分析的文本
   * @returns {Promise<Object>} - 情感分析结果
   */
  async analyzeSentiment(text) {
    try {
      const response = await apiClient.post('/ai-assistant/analyze-sentiment/', {
        text,
      });

      analyticsService.trackEvent('analyze_sentiment', {
        textLength: text.length,
      });

      return unwrapResponse(response);
    } catch (error) {
      console.error('情感分析失败:', error);
      analyticsService.trackError(error, { action: 'analyze_sentiment' });
      throw error;
    }
  }

  /**
   * 文本分类
   * 映射到后端统一处理入口 POST /ai-assistant/process/（tool=classify_text）
   * @param {string} text - 要分析的文本
   * @param {Array} categories - 可选的分类类别
   * @returns {Promise<Object>} - 分类结果
   */
  async classifyText(text, categories = []) {
    try {
      const response = await apiClient.post('/ai-assistant/process/', {
        tool: 'classify_text',
        text,
      });

      analyticsService.trackEvent('classify_text', {
        textLength: text.length,
        categoryCount: categories.length,
      });

      return unwrapResponse(response);
    } catch (error) {
      console.error('文本分类失败:', error);
      analyticsService.trackError(error, { action: 'classify_text' });
      throw error;
    }
  }

  /**
   * 实体识别
   * 后端暂无对应端点（原 `/ai/text/entities` 不存在），不做假接口调用。
   * @param {string} text - 要分析的文本
   * @returns {Promise<Array>} - 识别到的实体数组
   */
  async recognizeEntities(text) {
    const error = new Error(
      '后端暂不支持实体识别（见 docs/API契约缺陷池.md）',
    );
    analyticsService.trackError(error, {
      action: 'recognize_entities',
      textLength: typeof text === 'string' ? text.length : 0,
    });
    throw error;
  }
}

export default new TextAnalysisService();
