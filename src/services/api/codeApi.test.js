/**
 * codeApi 契约回归（backend/code_editor/urls.py、views/code_snippet.py）
 *
 * - 片段列表走真实可用的 GET /code/snippets/
 * - 后端不存在的 /code/languages/、/code/snippets/from-note/{id}/ 必须显式抛错
 */
jest.mock('./apiClient', () => ({
  __esModule: true,
  default: { get: jest.fn(), post: jest.fn(), put: jest.fn(), delete: jest.fn() },
}));

const api = require('./apiClient').default;
const codeApi = require('./codeApi');

describe('codeApi 端点契约', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    api.get.mockResolvedValue({ data: [] });
    api.post.mockResolvedValue({ data: {} });
  });

  test('getAllSnippets 走 GET /code/snippets/ 并透传筛选参数', async () => {
    await codeApi.getAllSnippets({ language: 'python', is_public: true });

    expect(api.get).toHaveBeenCalledTimes(1);
    expect(api.get).toHaveBeenCalledWith('/code/snippets/', {
      params: { language: 'python', is_public: true },
    });
  });

  test('getSupportedLanguages 后端无 /code/languages/ → reject，且不发请求', async () => {
    await expect(codeApi.getSupportedLanguages()).rejects.toThrow(
      '后端暂不支持 代码语言列表（见 docs/API契约缺陷池.md）'
    );
    expect(api.get).not.toHaveBeenCalled();
  });

  test('createSnippetFromNote 后端无 from-note 路由 → reject，且不发请求', async () => {
    await expect(
      codeApi.createSnippetFromNote('n-1', { title: 'x', code: 'print(1)', language: 'python' })
    ).rejects.toThrow('后端暂不支持 从笔记创建代码片段（见 docs/API契约缺陷池.md）');
    expect(api.post).not.toHaveBeenCalled();
  });
});
