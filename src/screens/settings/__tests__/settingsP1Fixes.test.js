/**
 * AUD-G-001 ~ AUD-G-006 静态契约回归。
 *
 * 这些修复都是「界面有入口，实际必失败」：忘记密码第二步恒抛错、
 * 绑定验证码调用不存在的方法、设置首次保存写错 schema 字段、
 * 主题双数据源、Toast 无宿主、第三方解绑缺 bindingId。
 */
const fs = require('fs');
const path = require('path');

const read = relative => fs.readFileSync(path.resolve(__dirname, relative), 'utf8');

describe('G 域 P1 修复静态契约（AUD-G-001 ~ G-006）', () => {
  test('G-001：忘记密码不再调用恒抛错的验证桩，验证码随重置一起提交', () => {
    const screen = read('../../auth/ForgotPasswordScreen.js');
    expect(screen).not.toContain('verifyResetCode');
    expect(screen).not.toContain('verification_id');
    expect(screen).toContain('verification_code: verificationCode');
    expect(screen).toContain('confirm_password: confirmPassword');

    const api = read('../../../services/api/authApi.js');
    expect(api).toContain('PasswordResetSerializer');
    expect(api).toContain('verification_code');
  });

  test('G-002：邮箱/手机绑定改调真实存在的发送验证码方法', () => {
    const email = read('../BindEmail.js');
    expect(email).toContain('userApi.sendEmailCode(email)');
    expect(email).not.toContain('userApi.sendVerificationCode');

    const phone = read('../BindPhone.js');
    expect(phone).toContain('userApi.sendPhoneCode(phone)');
    expect(phone).not.toContain('userApi.sendVerificationCode');

    const userApi = read('../../../services/api/userApi.js');
    expect(userApi).toContain('sendEmailCode');
    expect(userApi).toContain('sendPhoneCode');
  });

  test('G-003：StorageItem 写入使用 schema 的 created_at 字段', () => {
    const files = [
      '../../../context/ThemeContext.js',
      '../../../context/FontSizeContext.js',
      '../../../services/app/configService.js',
      '../../../services/app/appStateService.js',
      '../../../services/auth/devModeService.js',
      '../../../services/api.js',
      '../../../services/network/networkService.js',
      '../../../utils/realmStorage.js',
      '../../../utils/index.js',
    ];
    for (const file of files) {
      const source = read(file);
      expect(source).not.toMatch(/createdAt:\s*new Date\(\)/);
      expect(source).toContain('created_at: new Date()');
    }
  });

  test('G-004：主题选中态与展示均以 ThemeContext 为唯一数据源', () => {
    const themeScreen = read('../ThemeSettingsScreen.js');
    expect(themeScreen).toContain('themeType');
    expect(themeScreen).toContain('isSelected = themeType === value');
    expect(themeScreen).not.toContain('state.settings)');
    expect(themeScreen).not.toContain('updateSettings');
    expect(themeScreen).not.toContain('settings.theme ===');

    const settings = read('../SettingsScreen.js');
    expect(settings).toContain('themeType');
    expect(settings).toContain('description: themeType ===');
  });

  test('G-005：App 根部挂载全局 Toast 宿主', () => {
    const app = read('../../../App.js');
    expect(app).toContain("import Toast from './components/common/Toast'");
    expect(app).toContain('<Toast />');
  });

  test('G-006：解绑按 provider 调用后端子解绑端点，绑定状态来自 my_accounts', () => {
    const userApi = read('../../../services/api/userApi.js');
    expect(userApi).toContain('/auth/third-party/unbind/');
    expect(userApi).toContain('getThirdPartyAccounts');

    for (const [file, method] of [
      ['../BindQQ.js', 'unbindQQ'],
      ['../BindWechat.js', 'unbindWechat'],
    ]) {
      const screen = read(file);
      expect(screen).toContain('getThirdPartyAccounts');
      expect(screen).toContain(`${method}(binding?.id)`);
      expect(screen).not.toContain('setUserInfo(response.data.user)');
    }

    const view = read('../../../../backend/users/views/third_party.py');
    expect(view).toContain('def unbind_current');
    expect(view).toContain("provider not in ('qq', 'wechat')");

    const serializer = read('../../../../backend/users/serializers/third_party.py');
    expect(serializer).toContain('DocumentSerializer');
    expect(serializer).not.toContain('serializers.ModelSerializer');
  });
});
