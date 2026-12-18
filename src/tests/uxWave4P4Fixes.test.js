/**
 * Wave 4 体验基础契约（第四批：设置诚实性、资料同步失败、死代码、认证可测性）
 * G-007：通知页不再展示没有消费方的伪开关；
 * G-010：资料/头像云端失败必须可见、可重试；
 * G-012：未挂载的孤儿导航器/主题编辑器与失效 barrel 不回归；
 * G-014：认证三屏关键控件有 testID，导航测试只认渲染中的导航器。
 */
const fs = require('fs');
const path = require('path');

const read = (relativePath) =>
  fs.readFileSync(path.resolve(__dirname, relativePath), 'utf8');
const exists = (relativePath) =>
  fs.existsSync(path.resolve(__dirname, relativePath));

describe('Wave 4 设置诚实性与死代码契约', () => {
  test('G-007：通知页只保留有真实消费方的开关', () => {
    const source = read('../screens/settings/NotificationSettingsScreen.js');
    for (const supported of [
      'notificationEnabled',
      'reminderNotification',
      'syncNotification',
      'pushNotificationEnabled',
      'emailNotificationEnabled',
    ]) {
      expect(source).toContain(`key: '${supported}'`);
    }
    for (const fakeKey of [
      'communityNotification',
      'updateNotification',
      'inAppNotificationEnabled',
      'notificationSound',
      'notificationVibration',
      'notificationLED',
    ]) {
      expect(source).not.toContain(`key: '${fakeKey}'`);
    }
    expect(source).toContain('action.settings.notification.switch.');
    expect(source).toContain('社区互动与版本更新通知暂未接入');
  });

  test('G-007：免打扰时段保存后同样同步到服务端', () => {
    const source = read('../screens/settings/NotificationSettingsScreen.js');
    const quietBlock = source.slice(
      source.indexOf('const saveQuietHours'),
      source.indexOf('const openTimePicker'),
    );
    expect(quietBlock).toContain('syncNotificationPreferences(nextSettings)');
  });

  test('G-010：头像/资料云端失败不再静默，提供重试入口', () => {
    const source = read('../screens/settings/ProfileSettings.js');
    expect(source).toContain('uploadAvatarAsset');
    expect(source).toContain('pendingSync');
    expect(source).toContain("setInlineStatus('头像已保存到本地，云端同步失败')");
    expect(source).toContain("setInlineStatus('个人资料已保存到本地，云端同步失败')");
    expect(source).toContain('action.profile.retrySync');
    expect(source).not.toMatch(/userApi\.(uploadAvatar|updateProfile)\([^)]*\)\.catch\(\(\) => \{\}\)/);
    expect(source).not.toContain('本地已生效');
  });

  test('G-012：孤儿导航器/主题编辑器与失效 barrel 已清理', () => {
    expect(exists('../screens/settings/ThemeEditorScreen.js')).toBe(false);
    expect(exists('../navigation/KnowledgeNavigator.js')).toBe(false);

    const settingsBarrel = read('../screens/settings/index.js');
    expect(settingsBarrel).not.toContain('BackupRestoreScreen');

    const appNavigator = read('../navigation/AppNavigator.js');
    expect(appNavigator).not.toContain("case 'KnowledgeStack'");
    expect(appNavigator).not.toContain("case 'PersonalActivity'");
    expect(appNavigator).not.toContain("case 'KnowledgeGraph'");
  });

  test('G-014：认证三屏关键控件有 testID，导航测试限定渲染中的导航器', () => {
    const login = read('../screens/auth/LoginScreen.js');
    for (const id of [
      'screen.login',
      'input.login.identifier',
      'input.login.password',
      'action.login.submit',
      'action.login.forgotPassword',
    ]) {
      expect(login).toContain(`testID="${id}"`);
    }

    const register = read('../screens/auth/RegisterScreen.js');
    for (const id of [
      'screen.register',
      'input.register.username',
      'input.register.password',
      'action.register.submit',
    ]) {
      expect(register).toContain(`testID="${id}"`);
    }

    const forgot = read('../screens/auth/ForgotPasswordScreen.js');
    for (const id of [
      'screen.forgotPassword',
      'input.forgotPassword.email',
      'action.forgotPassword.sendCode',
    ]) {
      expect(forgot).toContain(`testID="${id}"`);
    }

    const navTest = read('../navigation/__tests__/navigationReachability.test.js');
    expect(navTest).toContain('renderedNavigators');
    expect(navTest).toContain("'AppNavigator.js'");
    expect(navTest).toContain("'SettingsNavigator.js'");
    expect(navTest).not.toContain('fs.readdirSync(NAV_DIR)');
  });
});
