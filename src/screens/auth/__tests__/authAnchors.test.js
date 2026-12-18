/**
 * AUD-G-014：认证三屏的可测性锚点与基础交互。
 * 只 mock 掉重依赖，验证真实屏幕组件在关键操作后会出现对应的
 * testID/输入项；不在本测试中覆盖真实网络与导航器。
 */
import React from 'react';
import { fireEvent, render } from '@testing-library/react-native';

jest.mock('../../../context/ThemeContext', () => {
  const colors = {
    background: '#fff',
    card: '#fff',
    text: '#111',
    textSecondary: '#666',
    primary: '#1D4ED8',
    secondary: '#60A5FA',
    hint: '#999',
  };
  const dimensions = { SHADOW: { MEDIUM: {} }, BORDER_RADIUS: { MEDIUM: 8 } };
  return {
    useTheme: () => ({ theme: { colors, dimensions }, colors, dimensions }),
  };
});

jest.mock('react-redux', () => ({
  useDispatch: () => jest.fn(),
  useSelector: selector =>
    selector({
      auth: { isLoading: false, error: null, user: null },
      user: { isLoading: false, error: null },
    }),
}));

jest.mock('../../../redux/slices/authSlice', () => ({
  login: jest.fn(),
  clearError: jest.fn(() => ({ type: 'auth/clearError' })),
}));

jest.mock('../../../services/api/authApi', () => ({
  __esModule: true,
  default: {
    login: jest.fn(),
    registerWithUsername: jest.fn(),
    registerWithPhone: jest.fn(),
    loginWithCode: jest.fn(),
    sendVerificationCode: jest.fn(),
    resetPassword: jest.fn(),
    verifyResetCode: jest.fn(),
  },
}));

jest.mock('../../../services/auth/authStorage', () => ({
  __esModule: true,
  default: { saveUser: jest.fn(), saveToken: jest.fn() },
}));

jest.mock('../../../services/networkErrorService', () => ({
  __esModule: true,
  default: { handleApiError: jest.fn() },
}));

jest.mock('../../../services/api', () => ({
  authApi: {
    login: jest.fn(),
    registerWithUsername: jest.fn(),
    registerWithPhone: jest.fn(),
    sendVerificationCode: jest.fn(),
  },
}));

jest.mock('../../../services/network/networkService', () => ({
  __esModule: true,
  default: {
    isConnected: true,
    checkConnection: jest.fn(() => new Promise(() => {})),
    addListener: jest.fn(() => jest.fn()),
    addNetworkListener: jest.fn(() => jest.fn()),
    removeListener: jest.fn(),
  },
}));

jest.mock('../../../config', () => ({
  DEV_MODE_CONFIG: { ENABLED: false, DEV_ACCOUNT: { username: 'developer' } },
}));

jest.mock('react-native-linear-gradient', () => {
  const { View } = require('react-native');
  return { __esModule: true, default: View };
});

jest.mock('../../../utils/haptics', () => {
  const noop = jest.fn();
  return {
    Haptics: { lightFeedback: noop, mediumFeedback: noop },
    lightFeedback: noop,
    mediumFeedback: noop,
  };
});

jest.mock('../../../components/common', () => {
  const ReactLib = require('react');
  const { Text, TextInput, View } = require('react-native');

  return {
    Input: ({ label, testID, value, onChangeText, error }) =>
      ReactLib.createElement(
        View,
        null,
        ReactLib.createElement(Text, null, label),
        ReactLib.createElement(TextInput, { testID, value, onChangeText }),
        error ? ReactLib.createElement(Text, null, error) : null,
      ),
    Button: ({ title, onPress, testID }) =>
      ReactLib.createElement(Text, { testID, onPress }, title),
    Loading: () => null,
  };
});

// jestSetup 的 react-native mock 未导出 KeyboardAvoidingView：
// 认证三屏都依赖它，这里在加载屏幕前补一个宿主组件名，不改变真实组件行为。
const reactNativeMock = require('react-native');
if (!reactNativeMock.KeyboardAvoidingView) {
  reactNativeMock.KeyboardAvoidingView = 'KeyboardAvoidingView';
}

const LoginScreen = require('../LoginScreen').default;
const RegisterScreen = require('../RegisterScreen').default;
const ForgotPasswordScreen = require('../ForgotPasswordScreen').default;

describe('认证屏可测性锚点（AUD-G-014）', () => {
  test('登录屏：登录/注册切换与验证码方式切换都有可达锚点', () => {
    const navigation = { navigate: jest.fn() };
    const { getByTestId, queryByTestId } = render(
      <LoginScreen navigation={navigation} />,
    );

    expect(getByTestId('screen.login')).toBeTruthy();
    expect(getByTestId('input.login.identifier')).toBeTruthy();
    expect(queryByTestId('input.login.confirmPassword')).toBeNull();

    fireEvent.press(getByTestId('action.login.tab.register'));
    expect(getByTestId('input.login.confirmPassword')).toBeTruthy();

    fireEvent.press(getByTestId('action.login.type.code'));
    expect(getByTestId('input.login.code')).toBeTruthy();

    // 忘记密码入口只在登录模式显示，先切回登录标签再验证。
    fireEvent.press(getByTestId('action.login.tab.login'));
    fireEvent.press(getByTestId('action.login.forgotPassword'));
    expect(navigation.navigate).toHaveBeenCalledWith('ForgotPassword');
  });

  test('登录屏：空标识符提交会显示错误态', () => {
    const { getByTestId } = render(
      <LoginScreen navigation={{ navigate: jest.fn() }} />,
    );
    fireEvent.press(getByTestId('action.login.submit'));
    expect(getByTestId('state.login.error')).toBeTruthy();
  });

  test('注册屏：三种注册方式切换与提交按钮可测', () => {
    const { getByTestId, queryByTestId } = render(
      <RegisterScreen navigation={{ navigate: jest.fn() }} />,
    );

    expect(getByTestId('screen.register')).toBeTruthy();
    expect(getByTestId('input.register.username')).toBeTruthy();
    expect(queryByTestId('input.register.phone')).toBeNull();

    fireEvent.press(getByTestId('action.register.type.phone'));
    expect(getByTestId('input.register.phone')).toBeTruthy();
    expect(getByTestId('input.register.code')).toBeTruthy();
    expect(getByTestId('action.register.sendCode')).toBeTruthy();

    fireEvent.press(getByTestId('action.register.type.email'));
    expect(getByTestId('input.register.email')).toBeTruthy();
    expect(getByTestId('action.register.submit')).toBeTruthy();
  });

  test('忘记密码屏：邮箱/手机切换与返回登录可测', () => {
    const navigation = { navigate: jest.fn() };
    const { getByTestId, queryByTestId } = render(
      <ForgotPasswordScreen navigation={navigation} />,
    );

    expect(getByTestId('screen.forgotPassword')).toBeTruthy();
    expect(getByTestId('input.forgotPassword.email')).toBeTruthy();
    expect(queryByTestId('input.forgotPassword.phone')).toBeNull();

    fireEvent.press(getByTestId('action.forgotPassword.type.phone'));
    expect(getByTestId('input.forgotPassword.phone')).toBeTruthy();

    fireEvent.press(getByTestId('action.forgotPassword.cancel'));
    expect(navigation.navigate).toHaveBeenCalledWith('Login');
  });
});
