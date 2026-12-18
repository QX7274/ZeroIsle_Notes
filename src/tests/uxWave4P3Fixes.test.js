/**
 * Wave 4 体验基础契约（第三批：设置与笔记数据）
 * A-011：写入 Realm date 字段的日期必须是 Date，更新时保留 created_at；
 * A-013：首页重命名落库失败必须回滚并提示，分享不能再是占位；
 * G-008：没有更新服务时不得伪装「已是最新」；
 * G-009：离线数据入口只能有一个；
 * G-013：协议/隐私入口必须导航到可达的本地页面。
 */
const fs = require('fs');
const path = require('path');

const read = (relativePath) =>
  fs.readFileSync(path.resolve(__dirname, relativePath), 'utf8');

describe('Wave 4 设置与笔记数据契约', () => {
  test('A-011：Realm date 字段只写 Date，卡片笔记更新保留 created_at', () => {
    const card = read('../screens/note/CardNoteScreen.js');
    // 卡片保存已改为 notesApi 统一写路径；created_at 的保留由 notesApi 负责。
    expect(card).toContain('notesApi.updateNote(currentNoteId, noteData)');
    expect(card).toContain('noteData.updated_at = new Date();');
    expect(card).not.toMatch(/(created_at|updated_at):\s*new Date\(\)\.toISOString\(\)/);

    const notesApiSource = read('../services/api/notesApi.js');
    expect(notesApiSource).toContain(
      'created_at: source.created_at ? new Date(source.created_at) : now',
    );

    const dateUtils = require('../utils/dateUtils');
    expect(dateUtils.toRealmDate('2026-01-01T00:00:00.000Z')).toBeInstanceOf(Date);
    const kept = new Date(1700000000000);
    expect(dateUtils.toRealmDate(kept)).toBe(kept);
    expect(dateUtils.toRealmDate('not-a-date')).toBeInstanceOf(Date);
  });

  test('A-011：导入与查看器的 Realm 写入不得再出现 ISO 日期字符串', () => {
    for (const file of [
      '../screens/common/HomeScreen.js',
      '../services/api/notesApi.js',
      '../components/common/SaveButton.js',
      '../screens/viewers/MarkdownViewer.js',
    ]) {
      const source = read(file);
      expect(source).not.toMatch(/(created_at|updated_at):\s*new Date\(\)\.toISOString\(\)/);
    }

    // 画布屏同时写原生桥（接受 ISO 串）与 Realm，只有 Realm 的 Object.assign 需要 Date
    const canvas = read('../screens/canvas/FluidInfiniteCanvasScreenNative.js');
    expect(canvas).toContain('updated_at: toRealmDate()');
    expect(canvas).not.toMatch(/Object\.assign\(note,[^}]*new Date\(\)\.toISOString\(\)/s);

    const pdf = read('../screens/viewers/PDFViewerNative.js');
    expect(pdf).toContain('pdfScale: zoomLevel,\n                  updated_at: toRealmDate(),');
    expect(pdf).not.toContain('note.updated_at = new Date().toISOString()');
  });

  test('A-013：首页重命名失败回滚并提示，不再静默', () => {
    const source = read('../screens/common/HomeScreen.js');
    expect(source).toContain('AUD-A-013');
    expect(source).toContain("Alert.alert('重命名失败', '标题未能保存，请检查存储空间后重试')");
    const catchBlock = source.slice(
      source.indexOf('后台更新数据库失败，回滚标题'),
      source.indexOf("Alert.alert('重命名失败'"),
    );
    expect(catchBlock).toContain('dispatch(updateNote(');
    expect(catchBlock).toContain('setNotes(prevNotes');
  });

  test('A-013：分享走系统分享面板，不再提示「即将推出」', () => {
    const source = read('../screens/common/HomeScreen.js');
    expect(source).toContain("require('react-native-share').default");
    expect(source).toContain('failOnCancel: false');
    expect(source).toContain('message: `${note.title || \'笔记\'}\\n\\n${content || \'\'}`');
    expect(source).not.toMatch(/Alert\.alert\([^)]*即将推出/);
  });

  test('G-008：检查更新如实报告「暂不支持」', () => {
    const cache = read('../services/cache/cacheService.js');
    expect(cache).toContain("throw new Error('当前版本暂不支持在线检查更新')");
    expect(cache).not.toContain('hasUpdate: false');

    const settings = read('../screens/settings/SettingsScreen.js');
    expect(settings).toContain("message.includes('暂不支持')");
    expect(settings).toContain('当前版本暂不支持在线检查更新，请通过应用商店获取新版本。');
  });

  test('G-009：离线数据入口只有一个', () => {
    const source = read('../screens/settings/SettingsScreen.js');
    const offlineEntries = source.match(/entry\.settings\.main\.offlineData/g) || [];
    expect(offlineEntries).toHaveLength(1);
    expect(source).not.toContain('离线管理');
  });

  test('G-013：协议与隐私入口导航到已注册的本地页面', () => {
    const navigator = read('../navigation/SettingsNavigator.js');
    expect(navigator).toContain(
      "import TermsOfServiceScreen from '../screens/settings/TermsOfServiceScreen';",
    );
    expect(navigator).toContain('name="TermsOfService"');
    expect(navigator).toContain('component={TermsOfServiceScreen}');

    const about = read('../screens/settings/AboutScreen.js');
    expect(about).toMatch(/title: '隐私政策',\s*route: 'TermsOfService'/);
    expect(about).toMatch(/title: '用户协议',\s*route: 'TermsOfService'/);
    expect(about).not.toContain('zeroislenotes.com/privacy');
    expect(about).not.toContain('zeroislenotes.com/terms');

    const terms = read('../screens/settings/TermsOfServiceScreen.js');
    expect(terms).toContain("from '../../context/ThemeContext'");
    expect(terms).not.toContain("from '../../theme/ThemeContext'");
    expect(terms).toContain('action.settings.terms.back');
  });
});
