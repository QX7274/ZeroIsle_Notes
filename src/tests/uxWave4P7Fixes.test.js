/**
 * Wave 4 批次 7 契约：纯信息型成功反馈改用非阻塞 Toast。
 *
 * 这些流程此前用 `Alert.alert('成功', ...)`，每次保存/导入/导出都要用户
 * 额外点一次「确定」；错误与需要用户确认的弹窗保持 Alert 不变。
 */
const fs = require('fs');
const path = require('path');

const read = relativePath =>
  fs.readFileSync(path.resolve(__dirname, relativePath), 'utf8');

describe('成功反馈非阻塞化（AUD-G-016）', () => {
  test('保存按钮使用 Toast 提示成功', () => {
    const saveButton = read('../components/common/SaveButton.js');
    expect(saveButton).toContain("showToast.success('内容已保存到本地')");
    expect(saveButton).not.toContain("Alert.alert('保存成功'");
  });

  test('首页导入/导出成功使用 Toast', () => {
    const home = read('../screens/common/HomeScreen.js');
    expect(home).toContain("showToast.success('导入PDF成功')");
    expect(home).toContain('showToast.success(`文件已导出到: ${destPath}`)');
    expect(home).toContain('showToast.success(`笔记已导出到: ${destPath}`)');
    expect(home).not.toContain("Alert.alert('成功', '导入PDF成功')");
    expect(home).not.toContain("Alert.alert('成功', `文件已导出到:");
    expect(home).not.toContain("Alert.alert('成功', `笔记已导出到:");
  });

  test('分类、动态草稿、上传与日历成功使用 Toast', () => {
    expect(read('../screens/personal_activity/CategoryManagerScreen.js')).not.toContain(
      "Alert.alert('成功'",
    );
    expect(
      read('../screens/personal_activity/ActivityFormScreen.js'),
    ).not.toContain("Alert.alert('已保存'");
    expect(read('../components/upload/UploadButton.js')).not.toContain(
      "Alert.alert('成功'",
    );
    expect(
      read('../components/reminder/CalendarIntegrationView.js'),
    ).not.toContain("Alert.alert('成功'");
  });

  test('复制、书签与文件处理成功使用 Toast', () => {
    expect(read('../components/voice/VoiceTranscription.js')).not.toContain(
      "Alert.alert('成功'",
    );
    expect(read('../components/common/AllInOneToolbar.js')).not.toContain(
      "Alert.alert('成功'",
    );
    expect(read('../components/common/CreateContentModal.js')).not.toContain(
      "Alert.alert('成功'",
    );
  });
});
