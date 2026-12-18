/**
 * 笔记模板 API（NA-DATA-10）。
 *
 * 后端：/api/v1/notes/templates/（DRF ViewSet）
 * - GET 列表/详情/公开模板
 * - POST 创建、PATCH 更新、DELETE 删除
 * - POST {id}/apply/ 复制为当前用户的 Markdown 笔记
 *
 * 模板只存在服务端，离线时明确拒绝，由模板选择器回退到内置模板并提示，
 * 不能把网络失败伪装成「没有模板」。
 */
import api from './apiClient';
import { unwrapResponse } from './unwrapResponse';
import { API_ENDPOINTS } from '../../config/api';
import { networkService } from '../network/networkService';

const offlineError = () => {
  const error = new Error('离线状态下无法使用服务端模板');
  error.code = 'OFFLINE';
  return error;
};

const requireOnline = () => {
  if (!networkService.isOnline()) {
    throw offlineError();
  }
};

const assertTemplate = value => {
  const data = unwrapResponse(value);
  if (!data || typeof data !== 'object' || Array.isArray(data) || !data.id) {
    throw new Error('模板服务返回格式不正确');
  }
  return data;
};

const assertTemplateList = value => {
  const data = unwrapResponse(value);
  if (!Array.isArray(data)) {
    throw new Error('模板服务返回格式不正确');
  }
  return data;
};

const templateApi = {
  async getTemplates(params = {}) {
    requireOnline();
    const response = await api.get(API_ENDPOINTS.NOTES.TEMPLATES, { params });
    return assertTemplateList(response);
  },

  async getPublicTemplates(limit = 50) {
    requireOnline();
    const response = await api.get(API_ENDPOINTS.NOTES.PUBLIC_TEMPLATES, {
      params: { limit },
    });
    const data = unwrapResponse(response);
    if (Array.isArray(data)) {
      return data;
    }
    throw new Error('公共模板服务返回格式不正确');
  },

  async getTemplate(id) {
    requireOnline();
    if (!id) {
      throw new Error('模板 ID 不能为空');
    }
    const response = await api.get(API_ENDPOINTS.NOTES.TEMPLATE_DETAIL(id));
    return assertTemplate(response);
  },

  async createTemplate(payload = {}) {
    requireOnline();
    const title = String(payload.title || '').trim();
    if (!title) {
      throw new Error('模板标题不能为空');
    }
    if (typeof payload.content !== 'string') {
      throw new Error('模板内容不能为空');
    }
    const body = {
      title,
      content: payload.content,
      description: payload.description || '',
      template_type: payload.template_type || payload.templateType || 'note',
      is_public: Boolean(payload.is_public),
    };
    if (payload.category_id) {
      body.category_id = payload.category_id;
    }
    if (Array.isArray(payload.tag_ids)) {
      body.tag_ids = payload.tag_ids;
    }
    const response = await api.post(API_ENDPOINTS.NOTES.TEMPLATES, body);
    return assertTemplate(response);
  },

  async updateTemplate(id, payload = {}) {
    requireOnline();
    if (!id) {
      throw new Error('模板 ID 不能为空');
    }
    const body = {};
    ['title', 'content', 'description', 'template_type', 'is_public'].forEach(
      key => {
        if (payload[key] !== undefined) {
          body[key] = payload[key];
        }
      },
    );
    if (payload.category_id !== undefined) {
      body.category_id = payload.category_id;
    }
    if (payload.tag_ids !== undefined) {
      body.tag_ids = payload.tag_ids;
    }
    const response = await api.patch(
      API_ENDPOINTS.NOTES.TEMPLATE_DETAIL(id),
      body,
    );
    return assertTemplate(response);
  },

  async deleteTemplate(id) {
    requireOnline();
    if (!id) {
      throw new Error('模板 ID 不能为空');
    }
    await api.delete(API_ENDPOINTS.NOTES.TEMPLATE_DETAIL(id));
    return {success: true};
  },

  /**
   * 应用模板，返回新建笔记的服务端 UUID。
   * @param {string} id 模板 ID
   * @param {string} [title] 自定义笔记标题；为空时用模板标题
   */
  async applyTemplate(id, title) {
    requireOnline();
    if (!id) {
      throw new Error('模板 ID 不能为空');
    }
    const body = {};
    const trimmed = String(title || '').trim();
    if (trimmed) {
      body.title = trimmed;
    }
    const response = await api.post(
      API_ENDPOINTS.NOTES.TEMPLATE_APPLY(id),
      body,
    );
    const data = unwrapResponse(response);
    if (!data || !data.note_id) {
      throw new Error('应用模板未返回笔记 ID');
    }
    return data;
  },
};

export default templateApi;
