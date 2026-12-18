/**
 * 管理后台 H 域 P2 修复静态契约（AUD-H-013 ~ AUD-H-020）。
 *
 * 这些问题同样是「构建/单测不报错，真人点击才暴露」：
 * 401 硬跳登录、头像上传 404、下载字段错位、统计恒 0、死链、
 * 测试门禁盲区、文档滞后、生产配置不可用。
 */
const fs = require('fs');
const path = require('path');

const SRC = path.resolve(__dirname, '..', '..', 'src');
const ADMIN_ROOT = path.resolve(__dirname, '..', '..', '..');
const BACKEND = path.join(ADMIN_ROOT, 'backend');
const REPO_ROOT = path.resolve(__dirname, '..', '..', '..', '..');

const read = relative => fs.readFileSync(path.join(SRC, relative), 'utf8');
const readBackend = relative =>
  fs.readFileSync(path.join(BACKEND, relative), 'utf8');
const readRepo = relative =>
  fs.readFileSync(path.join(REPO_ROOT, relative), 'utf8');

describe('H 域 P2 修复静态契约（AUD-H-013 ~ H-020）', () => {
  test('H-013：401 先静默刷新并重放，凭据接口不触发跳转', () => {
    const service = read('services/authService.js');
    expect(service).toContain('refreshAccessToken');
    expect(service).toContain("'/auth/refresh/'");
    expect(service).toContain('_retriedAfterRefresh');
    expect(service).toContain('isCredentialEndpoint');
    expect(service).toContain("'/auth/login/'");
    expect(service).toContain('redirectToLogin');
    expect(service).toContain('await refreshAccessToken()');
    // 旧实现是无条件清 token + 整页跳转。
    expect(service).not.toContain(
      "if (error.response && error.response.status === 401) {\n      // Token过期"
    );
  });

  test('H-014：头像上传死入口已移除并如实标注', () => {
    for (const page of [
      'pages/UserManagement/UserCreate.js',
      'pages/UserManagement/UserEdit.js',
    ]) {
      const source = read(page);
      expect(source).not.toContain('/api/upload/avatar');
      expect(source).toContain('头像上传暂未接入');
    }
  });

  test('H-015：笔记下载按详情字段取正文、标签与时间', () => {
    const list = read('pages/NoteManagement/NoteList.js');
    expect(list).toContain('getNoteDetail(record.id)');
    expect(list).toContain('note.tags_list');
    expect(list).toContain('note.created_at');
    expect(list).toContain('创建时间: ${note.created_at');

    const detail = read('pages/NoteManagement/NoteDetail.js');
    expect(detail).toContain('note.tags_list');
    expect(detail).toContain('note.created_at');
    expect(detail).toContain('创建时间: ${note.created_at');
    expect(detail).not.toContain('note.createdAt');
    expect(detail).not.toContain('note.tags?.map');
  });

  test('H-016：分类/标签笔记数量有真实聚合且页面按 id 建索引', () => {
    const serializer = readBackend('content/serializers.py');
    expect(serializer).toContain('notes_count = serializers.SerializerMethodField()');
    expect(serializer).toContain('Note.objects(category=obj).count()');
    expect(serializer).toContain('Note.objects(tags=obj).count()');

    const categoryPage = read('pages/NoteManagement/CategoryManagement.js');
    expect(categoryPage).toContain('statsMap[item.id] = item');
    expect(categoryPage).not.toContain('setCategoryStats(data);');

    const tagPage = read('pages/NoteManagement/TagManagement.js');
    expect(tagPage).toContain('statsMap[item.id] = item');
    expect(tagPage).not.toContain('setTagStats(data);');
  });

  test('H-017：菜单/顶栏死链已移除', () => {
    const layout = read('components/Layout/AdminLayout.js');
    expect(layout).not.toContain("navigate('/settings/profile')");
    expect(layout).not.toContain("navigate('/settings/account')");
    expect(layout).not.toContain("navigate('/notifications')");
    expect(layout).not.toContain('github.com/your-repo');
    expect(layout).toContain('通知功能暂未接入');
  });

  test('H-018：管理后台 pytest 覆盖 analytics 与备份服务测试', () => {
    const pytestIni = readBackend('pytest.ini');
    expect(pytestIni).toContain('analytics/tests');
    expect(pytestIni).toContain('settings_api/test_backup_service_enhanced.py');
  });

  test('H-019：宿主与鉴权文档已标记方案 B 实施', () => {
    const doc = readRepo('docs/管理后台宿主与鉴权隔离评估.md');
    expect(doc).toContain('方案 B 已实施');
    expect(doc).toContain('AUD-H-019');
  });

  test('H-020：SECRET_KEY / DEBUG / ALLOWED_HOSTS 可环境化且生产强校验', () => {
    const settings = readBackend('admin_backend/settings.py');
    expect(settings).toContain('ADMIN_ENV');
    expect(settings).toContain('ADMIN_SECRET_KEY');
    expect(settings).toContain('ADMIN_ALLOWED_HOSTS');
    expect(settings).toContain('ImproperlyConfigured');
    expect(settings).not.toContain('DEBUG = True');
  });
});
