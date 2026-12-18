/**
 * annotationApi 模块导入契约（NA-STACK-04）。
 *
 * 回归：曾从 `src/utils/constants` 导入 API_ENDPOINTS，该模块不存在/不导出，
 * 运行时是 TypeError；这里直接 require 模块，确保真实导入链可执行。
 */
describe('annotationApi 导入与端点解析', () => {
  test('模块可加载并解析出注释端点', () => {
    const annotationApi = require('../annotationApi');
    const { API_ENDPOINTS } = require('../../../constants/api');

    expect(annotationApi).toBeTruthy();
    expect(API_ENDPOINTS.NOTES.ANNOTATIONS).toBe('/notes/annotations/');
  });
});
