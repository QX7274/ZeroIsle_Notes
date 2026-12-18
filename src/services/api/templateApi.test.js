/**
 * templateApi 契约（NA-DATA-10）。
 *
 * 模板只存在服务端：离线必须抛错，由 UI 回退内置模板并提示；
 * 响应不是数组/对象时也要抛错，不能把格式异常伪装成「没有模板」。
 */
jest.mock('./apiClient', () => ({
  __esModule: true,
  default: {
    get: jest.fn(),
    post: jest.fn(),
    patch: jest.fn(),
    delete: jest.fn(),
  },
}));
jest.mock('../network/networkService', () => ({
  networkService: { isOnline: jest.fn() },
}));

const api = require('./apiClient').default;
const { networkService } = require('../network/networkService');
const { API_ENDPOINTS } = require('../../config/api');
const templateApi = require('./templateApi').default;

describe('templateApi', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    networkService.isOnline.mockReturnValue(true);
  });

  test('getTemplates 使用相对路径并透传参数', async () => {
    const list = [{ id: 't1', title: '周报' }];
    api.get.mockResolvedValue(list);

    await expect(templateApi.getTemplates({ category: 'c1' })).resolves.toBe(list);
    expect(api.get).toHaveBeenCalledWith(API_ENDPOINTS.NOTES.TEMPLATES, {
      params: { category: 'c1' },
    });
  });

  test('模板响应格式异常必须抛错', async () => {
    api.get.mockResolvedValue({ detail: 'ok' });
    await expect(templateApi.getTemplates()).rejects.toThrow(
      '模板服务返回格式不正确',
    );
  });

  test('离线时明确拒绝且不发请求', async () => {
    networkService.isOnline.mockReturnValue(false);

    await expect(templateApi.getTemplates()).rejects.toMatchObject({
      code: 'OFFLINE',
    });
    await expect(
      templateApi.createTemplate({ title: 't', content: 'c' }),
    ).rejects.toMatchObject({ code: 'OFFLINE' });
    expect(api.get).not.toHaveBeenCalled();
    expect(api.post).not.toHaveBeenCalled();
  });

  test('createTemplate 校验标题并映射分类/标签/类型', async () => {
    api.post.mockResolvedValue({ id: 't-new', title: '项目模板' });

    const result = await templateApi.createTemplate({
      title: '  项目模板  ',
      content: '# 项目',
      category_id: 'c1',
      tag_ids: ['tag1'],
      template_type: 'project',
      is_public: true,
    });

    expect(result.id).toBe('t-new');
    expect(api.post).toHaveBeenCalledWith(API_ENDPOINTS.NOTES.TEMPLATES, {
      title: '项目模板',
      content: '# 项目',
      description: '',
      template_type: 'project',
      is_public: true,
      category_id: 'c1',
      tag_ids: ['tag1'],
    });
  });

  test('createTemplate 空标题或非字符串内容不发请求', async () => {
    await expect(
      templateApi.createTemplate({ title: '   ', content: 'c' }),
    ).rejects.toThrow('模板标题不能为空');
    await expect(
      templateApi.createTemplate({ title: 't', content: null }),
    ).rejects.toThrow('模板内容不能为空');
    expect(api.post).not.toHaveBeenCalled();
  });

  test('updateTemplate 只提交出现过的字段并走 PATCH', async () => {
    api.patch.mockResolvedValue({ id: 't1', title: '新标题' });

    await templateApi.updateTemplate('t1', {
      title: '新标题',
      category_id: null,
      tag_ids: [],
    });

    expect(api.patch).toHaveBeenCalledWith(
      API_ENDPOINTS.NOTES.TEMPLATE_DETAIL('t1'),
      { title: '新标题', category_id: null, tag_ids: [] },
    );
  });

  test('deleteTemplate 走详情路径', async () => {
    api.delete.mockResolvedValue('');

    await expect(templateApi.deleteTemplate('t1')).resolves.toEqual({
      success: true,
    });
    expect(api.delete).toHaveBeenCalledWith(
      API_ENDPOINTS.NOTES.TEMPLATE_DETAIL('t1'),
    );
  });

  test('applyTemplate 携带自定义标题并要求返回 note_id', async () => {
    api.post.mockResolvedValue({ note_id: 'n1', title: '周一会议' });

    await expect(templateApi.applyTemplate('t1', ' 周一会议 ')).resolves.toEqual(
      { note_id: 'n1', title: '周一会议' },
    );
    expect(api.post).toHaveBeenCalledWith(
      API_ENDPOINTS.NOTES.TEMPLATE_APPLY('t1'),
      { title: '周一会议' },
    );

    api.post.mockResolvedValue({});
    await expect(templateApi.applyTemplate('t1')).rejects.toThrow(
      '应用模板未返回笔记 ID',
    );
  });

  test('getPublicTemplates 走独立 action', async () => {
    api.get.mockResolvedValue([]);
    await templateApi.getPublicTemplates(20);
    expect(api.get).toHaveBeenCalledWith(API_ENDPOINTS.NOTES.PUBLIC_TEMPLATES, {
      params: { limit: 20 },
    });
  });
});
