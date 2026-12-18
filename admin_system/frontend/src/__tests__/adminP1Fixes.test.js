/**
 * 管理后台 H 域 P1 修复静态契约（AUD-H-002 ~ AUD-H-012）。
 *
 * 这些问题都属于「页面看似有功能，实际请求参数/路径/解包错位」，
 * 构建、lint 与后端单测都不会报错，只有真人在页面点击才暴露。
 * 因此用源码级断言把这些契约固定下来。
 */
const fs = require('fs');
const path = require('path');

const SRC = path.resolve(__dirname, '..', '..', 'src');
const BACKEND = path.resolve(__dirname, '..', '..', '..', 'backend');

const read = relative => fs.readFileSync(path.join(SRC, relative), 'utf8');
const readBackend = relative => fs.readFileSync(path.join(BACKEND, relative), 'utf8');

describe('H 域 P1 修复静态契约（AUD-H-002 ~ H-012）', () => {
  test('H-002/H-003：用户列表参数名与统计字段均已映射到后端口径', () => {
    const service = read('services/userService.js');
    expect(service).toContain('query.search = params.keyword');
    expect(service).toContain('query.start_date');
    expect(service).toContain('query.end_date');
    expect(service).toContain('query.ordering');
    expect(service).toContain('params.sortOrder === \'descend\'');
    expect(service).toContain('totalUsers: data.total_users ?? 0');
    expect(service).toContain('todayNewUsers: data.new_users_today ?? 0');
  });

  test('H-004：用户/笔记评论按 user_id / note_id 过滤并解包分页结果', () => {
    const service = read('services/contentService.js');
    expect(service).toContain('user_id: userId');
    expect(service).toContain('note_id: noteId');
    expect(service).not.toContain('userId: userId');
    expect(service).not.toContain('noteId: noteId');
    expect(service).toContain('response.data?.results ?? response.data ?? []');
  });

  test('H-005：导出历史解包 {count,results}', () => {
    const service = read('services/logService.js');
    expect(service).toContain('data: payload.results || []');
  });

  test('H-006：导出与下载改为带 Bearer 的 blob 请求', () => {
    const helper = read('services/downloadService.js');
    expect(helper).toContain('responseType: \'blob\'');
    expect(helper).toContain("url.startsWith('/api/') ? url.slice(4) : url");
    expect(helper).toContain('link.download');

    const log = read('services/logService.js');
    expect(log).toContain("downloadUrlWithAuth(\n      `/logs/admin-logs/export/");
    expect(log).toContain("downloadUrlWithAuth(\n      `/logs/system-logs/export/");
    expect(log).not.toContain("window.open(url, '_blank')");

    const analytics = read('services/analyticsService.js');
    expect(analytics).toContain('downloadUrlWithAuth(');
    expect(analytics).not.toContain("window.open(url, '_blank')");

    const setting = read('services/settingService.js');
    expect(setting).toContain('downloadUrlWithAuth(');
    expect(setting).not.toContain("window.open(url, '_blank')");

    const stats = read('services/statsService.js');
    expect(stats).toContain('downloadJsonWithAuth');
    expect(stats).toContain("api.get('/stats/dashboard/'");
    expect(stats).not.toContain("window.open(url, '_blank')");
  });

  test('H-007：报表删除、模板 CRUD 接真实接口并解析 template_config', () => {
    const service = read('services/analyticsService.js');
    expect(service).toContain('export const deleteReport');
    expect(service).toContain('export const createReportTemplate');
    expect(service).toContain('export const updateReportTemplate');
    expect(service).toContain('export const deleteReportTemplate');
    expect(service).toContain('data: payload.results || []');

    const list = read('pages/Analytics/ReportList.js');
    expect(list).toContain('await deleteReport(record.id)');
    expect(list).not.toContain('// 删除报表的逻辑');

    const templates = read('pages/Analytics/ReportTemplates.js');
    expect(templates).toContain('await createReportTemplate(payload)');
    expect(templates).toContain('await updateReportTemplate(currentTemplate.id, payload)');
    expect(templates).toContain('await deleteReportTemplate(record.id)');
    expect(templates).toContain('JSON.parse(raw)');
  });

  test('H-008/H-009：管理员页消费真实返回形状并使用 reset_password 动作', () => {
    const page = read('pages/SystemSettings/AdminManagement.js');
    expect(page).toContain('data.data || []');
    expect(page).toContain('data.results || []');
    expect(page).toContain('role: admin.role');
    expect(page).toContain('status: admin.status');
    expect(page).toContain('resetAdminPassword(editingAdmin.id)');
    expect(page).not.toContain('passwordForm');

    const service = read('services/settingsService.js');
    expect(service).toContain('resetAdminPassword');
    expect(service).toContain('/reset_password/');

    const backend = readBackend('settings_api/admin_views.py');
    expect(backend).toContain('"lastLoginIp"');
  });

  test('H-010：系统/安全配置失败不再返回 mock 成功', () => {
    const service = read('services/settingsService.js');
    // 断言实际调用，不误伤解释历史缺陷的注释。
    expect(service).not.toMatch(/return mockSystemConfig\(\)/);
    expect(service).not.toMatch(/return mockSecurityConfig\(\)/);
    expect(service).not.toMatch(/return mockAnnouncements\(params\)/);
    expect(service).not.toMatch(/return mockBackups\(\)/);
    expect(service).toContain("throw new Error('安全配置内容不是合法 JSON");
  });

  test('H-011：同步服务不再只累加计数，委托真实 upsert 服务', () => {
    const backend = readBackend('sync/services.py');
    expect(backend).not.toContain('// 这里可以添加用户数据处理逻辑');
    expect(backend).not.toContain('查询条件');
    expect(backend).toContain('UserService().sync_users');
    expect(backend).toContain('ContentService().sync_notes');
    expect(backend).toContain('ContentService().sync_categories');
    expect(backend).toContain('ContentService().sync_tags');
  });

  test('H-012：登出在黑名单未启用时仍返回成功', () => {
    const backend = readBackend('auth_api/views.py');
    expect(backend).toContain('登出时跳过 token 黑名单');
    expect(backend).toContain('return Response({\n            \'status\': \'success\',');
    expect(backend).not.toContain("f'登出失败: {str(e)}'");
  });
});
