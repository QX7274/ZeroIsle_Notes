/**
 * Wave 4 体验基础契约（第一批）
 * UX-02：错误态必须有重试入口，且重试真正重新加载；
 * UX-04：平板优先不得退回固定 400 宽；
 * UX-05：删除从未挂载的重复知识图谱/思维导图堆栈。
 */
const fs = require('fs');
const path = require('path');

const read = (relativePath) =>
  fs.readFileSync(path.resolve(__dirname, relativePath), 'utf8');

describe('Wave 4 体验基础契约', () => {
  test('UX-02：NoteList 错误态提供重试，并重新执行加载 effect', () => {
    const source = read('../screens/note/NoteListScreen.js');
    expect(source).toContain('action.noteList.retry');
    expect(source).toContain('state.noteList.error');
    expect(source).toContain('setReloadToken');
    expect(source).toContain('[tagFilter, reloadToken]');
    expect(source).not.toMatch(/error \? \(\s*<View style=\{styles\.centerContainer\}>\s*<Text[^>]*>\{error\}<\/Text>/);
  });

  test('UX-04：忘记密码页 logo 使用比例宽度，不再写死 400', () => {
    const source = read('../screens/auth/ForgotPasswordScreen.js');
    expect(source).toContain('maxWidth: 400');
    expect(source).toContain("width: '70%'");
    expect(source).not.toMatch(/logo:\s*\{[^}]*width:\s*400,/s);
  });

  test('UX-12：NoteList 空态给出下一步入口', () => {
    const source = read('../screens/note/NoteListScreen.js');
    expect(source).toContain('state.noteList.empty');
    expect(source).toContain('action.noteList.empty.goHome');
    expect(source).toContain("navigation.navigate('Home')");
  });

  test('UX-03：核心笔记屏补无障碍标签', () => {
    const editor = read('../screens/note/NoteEditorScreen.js');
    for (const label of ['分享笔记', '查看版本历史', '保存笔记', '关闭版本对比']) {
      expect(editor).toContain(`accessibilityLabel="${label}"`);
    }
    const card = read('../screens/note/CardNoteScreen.js');
    for (const label of ['选择卡片样式', '添加图片', '选择封面', '笔记标题', '笔记正文', '停止语音识别']) {
      expect(card).toContain(`accessibilityLabel="${label}"`);
    }
    const pdf = read('../screens/viewers/PDFViewerNative.js');
    for (const label of ['重新导入文档', '开始转换文档', '重试加载文档']) {
      expect(pdf).toContain(`accessibilityLabel="${label}"`);
    }
  });

  test('UX-06：版本恢复成功使用 Toast，不再用成功 Alert', () => {
    const editor = read('../screens/note/NoteEditorScreen.js');
    expect(editor).toContain("require('../../components/common/ToastHelper')");
    expect(editor).toContain('showToast.success');
    expect(editor).not.toContain("Alert.alert('已恢复'");
  });

  test('UX-05：未挂载的重复堆栈不得回归，NodeDetail 在 AppNavigator 只注册一次', () => {
    const appNavigator = read('../navigation/AppNavigator.js');
    expect(appNavigator).not.toMatch(/const KnowledgeGraphStack\s*=/);
    expect(appNavigator).not.toMatch(/const MindMapStack\s*=/);
    expect(appNavigator).not.toMatch(/const CategoryStack\s*=/);
    expect(appNavigator).not.toMatch(/const PersonalActivityStack\s*=/);
    expect(appNavigator).not.toContain('component={KnowledgeGraphStack}');
    expect(appNavigator).not.toContain('component={MindMapStack}');
    expect(appNavigator).not.toContain('component={CategoryStack}');
    expect(appNavigator).not.toContain('component={PersonalActivityStack}');
    const nodeDetailRegistrations = appNavigator.match(/name="NodeDetail"/g) || [];
    expect(nodeDetailRegistrations).toHaveLength(1);
  });
});
