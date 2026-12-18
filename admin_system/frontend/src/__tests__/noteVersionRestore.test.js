/**
 * NA-STACK-01：管理后台「版本历史」两个按钮的静态契约。
 *
 * 历史缺陷：按钮没有 onClick，service 直接抛「暂未实现」，
 * 后端也没有恢复端点。这里锁定页面、service 与后端 action 的接线，
 * 防止再次退化成只渲染按钮的假功能。
 */
const fs = require('fs');
const path = require('path');

const SRC = path.resolve(__dirname, '..', '..', 'src');
const BACKEND = path.resolve(__dirname, '..', '..', '..', 'backend');
const read = relative => fs.readFileSync(path.join(SRC, relative), 'utf8');
const readBackend = relative => fs.readFileSync(path.join(BACKEND, relative), 'utf8');

describe('NA-STACK-01 笔记版本恢复', () => {
  test('service 调用真实恢复端点并传 version_id', () => {
    const service = read('services/noteService.js');
    expect(service).toContain('${BASE}${id}/restore_version/');
    expect(service).toContain('version_id: versionId');
    expect(service).not.toContain('版本恢复暂未实现');
  });

  test('详情页两个按钮都有真实 onClick 与预览内容', () => {
    const page = read('pages/NoteManagement/NoteDetail.js');
    expect(page).toContain('restoreNoteVersion');
    expect(page).toContain('onClick={() => handleViewVersion(record)}');
    expect(page).toContain('onClick={() => handleRestoreVersion(record)}');
    expect(page).toContain('versionPreview.content');
    expect(page).toContain('当前版本');
  });

  test('后端 action 写入主后端版本字段并取消旧 current', () => {
    const view = readBackend('../backend/content/views.py');
    expect(view).toContain("url_path='restore_version'");
    expect(view).toContain('restored_from=version');
    expect(view).toContain('is_current=False');
    expect(view).toContain('NoteVersionSerializer(restored)');
  });
});
