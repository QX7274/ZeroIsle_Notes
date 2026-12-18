/**
 * Wave 4 批次 8 契约：ToastHelper 懒加载 Redux store，剩余信息型成功提示收敛。
 */
const fs = require('fs');
const path = require('path');

const read = relativePath =>
  fs.readFileSync(path.resolve(__dirname, relativePath), 'utf8');

describe('Toast 宿主懒加载与剩余成功提示（AUD-G-016）', () => {
  test('ToastHelper 不在模块加载阶段 import Redux store', () => {
    const helper = read('../components/common/ToastHelper.js');
    expect(helper).not.toContain("import store from '../../redux/store'");
    expect(helper).toContain('resolveToastRuntime');
    expect(helper).toContain("require('../../redux/store')");
  });

  test('注册成功与验证码提示改为 Toast', () => {
    const register = read('../screens/auth/RegisterScreen.js');
    expect(register).toContain("showToast.success('欢迎加入零屿笔记！')");
    expect(register).toContain("showToast.info('验证码已发送，请注意查收')");
    expect(register).not.toContain(
      "Alert.alert('注册成功', '欢迎加入零屿笔记！')",
    );
  });

  test('复制类提示改为非阻塞 Toast', () => {
    expect(read('../screens/ai/AIAssistantScreen.js')).not.toContain(
      "Alert.alert('提示', '已复制到剪贴板')",
    );
    expect(read('../components/ai/ChatMessage.js')).not.toContain(
      "Alert.alert('提示', '已复制到剪贴板')",
    );
    expect(read('../components/common/AllInOneToolbar.js')).toContain(
      "notifySuccess('结果已复制到剪贴板')",
    );
  });

  test('PDF 片段保存与索引完成改为 Toast', () => {
    const pdf = read('../screens/viewers/PDFViewerNative.js');
    expect(pdf).toContain("showToast.success('片段已保存到本地知识库')");
    expect(pdf).toContain(
      'showToast.success(`已成功为 ${snippetsAdded} 页内容创建索引。`)',
    );
    expect(pdf).not.toContain("Alert.alert('已保存', '片段已保存到本地知识库')");
    expect(pdf).not.toContain("Alert.alert('索引完成'");
  });
});
