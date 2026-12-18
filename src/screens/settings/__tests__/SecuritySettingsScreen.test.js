/**
 * NA-EXT-07：应用锁设置页行为契约。
 *
 * 覆盖应用锁/生物识别、内容保护与 Realm 数据库加密的界面契约：
 * 开关必须调用真实服务并只在成功时写入设置，不能出现“开了但没生效”。
 */
const React = require('react');
const { Alert } = require('react-native');
const { render, fireEvent, waitFor } = require('@testing-library/react-native');

const mockDispatch = jest.fn();
const mockState = {
  settings: {
    security: {
      appLockEnabled: false,
      biometricEnabled: false,
      autoLockEnabled: false,
      autoLockTimeout: 300000,
    },
  },
};
const mockToast = {
  success: jest.fn(),
  error: jest.fn(),
  warning: jest.fn(),
  info: jest.fn(),
};
const mockContentProtection = {
  applyScreenshotProtection: jest.fn(async () => ({
    supported: true,
    applied: true,
    mode: 'prevent',
    reason: '',
  })),
  clearClipboard: jest.fn(async () => ({ cleared: true, native: true })),
  subscribeScreenSecurityEvents: jest.fn(() => jest.fn()),
};
const mockRealmEncryption = {
  getRealmEncryptionStatus: jest.fn(async () => ({
    state: 'plaintext',
    available: true,
    enabled: false,
    pending: false,
  })),
  requestRealmEncryption: jest.fn(async () => ({
    state: 'pending-enable',
    available: true,
    enabled: false,
    pending: true,
    target: 'encrypted',
  })),
  requestRealmDecryption: jest.fn(async () => ({
    state: 'pending-disable',
    available: true,
    enabled: true,
    pending: true,
    target: 'plaintext',
  })),
  cancelRealmEncryptionRequest: jest.fn(async () => ({
    state: 'plaintext',
    available: true,
    enabled: false,
    pending: false,
  })),
};
const mockSecurity = {
  hasPin: jest.fn(async () => false),
  isBiometricAvailable: jest.fn(async () => false),
  setPin: jest.fn(async () => true),
  verifyPin: jest.fn(async () => false),
  clearPin: jest.fn(async () => undefined),
  enableBiometric: jest.fn(async () => true),
  disableBiometric: jest.fn(async () => undefined),
};

jest.mock('react-redux', () => ({
  useDispatch: () => mockDispatch,
  useSelector: selector => selector(mockState),
}));
jest.mock('../../../context/ThemeContext', () => ({
  useTheme: () => ({
    theme: {
      colors: {
        background: '#F3F8FF',
        card: '#FFFFFF',
        text: '#111827',
        textSecondary: '#6B7280',
        primary: '#2563EB',
        border: '#E5E7EB',
        error: '#DC2626',
      },
    },
  }),
}));
jest.mock('react-native-safe-area-context', () => ({
  SafeAreaView: 'SafeAreaView',
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));
jest.mock('../../../components/common/ToastHelper', () => ({
  showToast: mockToast,
}));
jest.mock('../../../services/security/contentProtectionService', () => ({
  __esModule: true,
  default: mockContentProtection,
  DEFAULT_CONTENT_PROTECTION_SETTINGS: {
    screenshotProtection: false,
    clipboardProtection: false,
    watermarkEnabled: false,
    watermarkText: '零屿笔记',
  },
  MAX_WATERMARK_LENGTH: 30,
  normalizeWatermarkText: value =>
    String(value == null ? '' : value)
      .replace(/[\r\n\t]+/g, ' ')
      .trim()
      .slice(0, 30),
}));
jest.mock('../../../services/security/realmEncryptionService', () => ({
  __esModule: true,
  default: mockRealmEncryption,
}));
jest.mock('../../../services/security/securityService', () => ({
  __esModule: true,
  default: mockSecurity,
  DEFAULT_SECURITY_SETTINGS: {
    appLockEnabled: false,
    biometricEnabled: false,
    autoLockEnabled: false,
    autoLockTimeout: 300000,
  },
  isValidPin: value => /^\d{4,6}$/.test(String(value || '')),
  normalizePin: value =>
    String(value == null ? '' : value)
      .replace(/\D/g, '')
      .slice(0, 6),
}));
jest.mock('../../../utils/motion', () => ({
  modalAnimationType: () => 'fade',
}));

const SecuritySettingsScreen = require('../SecuritySettingsScreen').default;

const renderScreen = () =>
  render(<SecuritySettingsScreen navigation={{ goBack: jest.fn() }} />);

describe('SecuritySettingsScreen', () => {
  let alertSpy;

  beforeEach(() => {
    jest.clearAllMocks();
    alertSpy = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
    mockRealmEncryption.getRealmEncryptionStatus.mockResolvedValue({
      state: 'plaintext',
      available: true,
      enabled: false,
      pending: false,
    });
    mockRealmEncryption.requestRealmEncryption.mockResolvedValue({
      state: 'pending-enable',
      available: true,
      enabled: false,
      pending: true,
      target: 'encrypted',
    });
    mockRealmEncryption.requestRealmDecryption.mockResolvedValue({
      state: 'pending-disable',
      available: true,
      enabled: true,
      pending: true,
      target: 'plaintext',
    });
    mockRealmEncryption.cancelRealmEncryptionRequest.mockResolvedValue({
      state: 'plaintext',
      available: true,
      enabled: false,
      pending: false,
    });
    mockState.settings.security = {
      appLockEnabled: false,
      biometricEnabled: false,
      autoLockEnabled: false,
      autoLockTimeout: 300000,
    };
    mockSecurity.hasPin.mockResolvedValue(false);
    mockSecurity.isBiometricAvailable.mockResolvedValue(false);
    mockSecurity.verifyPin.mockResolvedValue(false);
    mockContentProtection.applyScreenshotProtection.mockResolvedValue({
      supported: true,
      applied: true,
      mode: 'prevent',
      reason: '',
    });
  });

  test('开启应用锁但未设置 PIN 时先要求设置 PIN', async () => {
    const { getByTestId } = renderScreen();
    fireEvent(getByTestId('switch.security.appLock'), 'valueChange', true);

    await waitFor(() => expect(getByTestId('input.security.pin')).toBeTruthy());
    fireEvent.changeText(getByTestId('input.security.pin'), '1234');
    fireEvent.changeText(getByTestId('input.security.pinConfirm'), '1234');
    fireEvent.press(getByTestId('action.security.pin.save'));

    await waitFor(() => expect(mockSecurity.setPin).toHaveBeenCalledWith('1234'));
    expect(mockDispatch).toHaveBeenCalledWith({
      type: expect.stringContaining('settings/updateSettings'),
      payload: expect.objectContaining({
        security: expect.objectContaining({ appLockEnabled: true }),
      }),
    });
  });

  test('两次 PIN 不一致时不写入 Keychain', async () => {
    const { getByTestId } = renderScreen();
    fireEvent(getByTestId('switch.security.appLock'), 'valueChange', true);
    await waitFor(() => expect(getByTestId('input.security.pin')).toBeTruthy());

    fireEvent.changeText(getByTestId('input.security.pin'), '1234');
    fireEvent.changeText(getByTestId('input.security.pinConfirm'), '5678');
    fireEvent.press(getByTestId('action.security.pin.save'));

    await waitFor(() => expect(getByTestId('state.security.pinError')).toBeTruthy());
    expect(mockSecurity.setPin).not.toHaveBeenCalled();
  });

  test('关闭应用锁必须校验当前 PIN', async () => {
    mockState.settings.security.appLockEnabled = true;
    mockSecurity.hasPin.mockResolvedValue(true);
    mockSecurity.verifyPin.mockResolvedValue(true);

    const { getByTestId } = renderScreen();
    await waitFor(() => expect(mockSecurity.hasPin).toHaveBeenCalled());
    fireEvent(getByTestId('switch.security.appLock'), 'valueChange', false);
    await waitFor(() => expect(getByTestId('input.security.pin')).toBeTruthy());

    fireEvent.changeText(getByTestId('input.security.pin'), '1234');
    fireEvent.press(getByTestId('action.security.pin.save'));

    await waitFor(() => expect(mockSecurity.verifyPin).toHaveBeenCalledWith('1234'));
    expect(mockSecurity.clearPin).toHaveBeenCalled();
    expect(mockSecurity.disableBiometric).toHaveBeenCalled();
    expect(mockDispatch).toHaveBeenCalledWith(
      expect.objectContaining({
        payload: expect.objectContaining({
          security: expect.objectContaining({
            appLockEnabled: false,
            biometricEnabled: false,
          }),
        }),
      }),
    );
  });

  test('PIN 错误时保持应用锁开启', async () => {
    mockState.settings.security.appLockEnabled = true;
    mockSecurity.hasPin.mockResolvedValue(true);
    mockSecurity.verifyPin.mockResolvedValue(false);

    const { getByTestId, getByText } = renderScreen();
    fireEvent(getByTestId('switch.security.appLock'), 'valueChange', false);
    await waitFor(() => expect(getByTestId('input.security.pin')).toBeTruthy());

    fireEvent.changeText(getByTestId('input.security.pin'), '9999');
    fireEvent.press(getByTestId('action.security.pin.save'));

    await waitFor(() =>
      expect(getByTestId('state.security.pinError')).toBeTruthy(),
    );
    expect(getByText(/PIN 不正确/)).toBeTruthy();
    expect(mockSecurity.clearPin).not.toHaveBeenCalled();
  });

  test('设备不支持生物识别时不开启并提示', async () => {
    mockState.settings.security.appLockEnabled = true;
    mockSecurity.hasPin.mockResolvedValue(true);

    const { getByTestId } = renderScreen();
    await waitFor(() => expect(mockSecurity.isBiometricAvailable).toHaveBeenCalled());
    fireEvent(getByTestId('switch.security.biometric'), 'valueChange', true);

    await waitFor(() => expect(mockToast.error).toHaveBeenCalled());
    expect(mockSecurity.enableBiometric).not.toHaveBeenCalled();
  });

  test('生物识别可用时写入受保护令牌并更新开关', async () => {
    mockState.settings.security.appLockEnabled = true;
    mockSecurity.hasPin.mockResolvedValue(true);
    mockSecurity.isBiometricAvailable.mockResolvedValue(true);

    const { getByTestId } = renderScreen();
    await waitFor(() => expect(mockSecurity.isBiometricAvailable).toHaveBeenCalled());
    fireEvent(getByTestId('switch.security.biometric'), 'valueChange', true);

    await waitFor(() => expect(mockSecurity.enableBiometric).toHaveBeenCalled());
    expect(mockDispatch).toHaveBeenCalledWith(
      expect.objectContaining({
        payload: expect.objectContaining({
          security: expect.objectContaining({ biometricEnabled: true }),
        }),
      }),
    );
  });

  test('自动锁屏超时候选写入设置', async () => {
    mockState.settings.security.appLockEnabled = true;
    mockState.settings.security.autoLockEnabled = true;

    const { getByTestId } = renderScreen();
    await waitFor(() => expect(getByTestId('action.security.timeout.1')).toBeTruthy());
    fireEvent.press(getByTestId('action.security.timeout.1'));

    expect(mockDispatch).toHaveBeenCalledWith(
      expect.objectContaining({
        payload: expect.objectContaining({
          security: expect.objectContaining({ autoLockTimeout: 60000 }),
        }),
      }),
    );
  });

  test('切换到修改 PIN 时不重复写应用锁开关', async () => {
    mockState.settings.security.appLockEnabled = true;
    mockSecurity.hasPin.mockResolvedValue(true);

    const { getByTestId } = renderScreen();
    await waitFor(() => expect(getByTestId('action.security.changePin')).toBeTruthy());
    fireEvent.press(getByTestId('action.security.changePin'));
    fireEvent.changeText(getByTestId('input.security.pin'), '4321');
    fireEvent.changeText(getByTestId('input.security.pinConfirm'), '4321');
    fireEvent.press(getByTestId('action.security.pin.save'));

    await waitFor(() => expect(mockSecurity.setPin).toHaveBeenCalledWith('4321'));
    expect(mockDispatch).not.toHaveBeenCalledWith(
      expect.objectContaining({
        payload: expect.objectContaining({
          security: expect.objectContaining({ appLockEnabled: true }),
        }),
      }),
    );
  });

  test('开启截屏保护会调用原生模块并写入设置', async () => {
    const { getByTestId } = renderScreen();
    fireEvent(
      getByTestId('switch.security.screenshotProtection'),
      'valueChange',
      true,
    );

    await waitFor(() =>
      expect(
        mockContentProtection.applyScreenshotProtection,
      ).toHaveBeenCalledWith(true),
    );
    expect(mockDispatch).toHaveBeenCalledWith({
      type: expect.stringContaining('settings/updateSettings'),
      payload: expect.objectContaining({
        security: expect.objectContaining({ screenshotProtection: true }),
      }),
    });
    expect(mockToast.success).toHaveBeenCalledWith(
      '截屏保护已开启，将阻止截屏与录屏',
    );
  });

  test('iOS 检测模式如实提示无法阻止系统截屏', async () => {
    mockContentProtection.applyScreenshotProtection.mockResolvedValue({
      supported: true,
      applied: false,
      mode: 'detect',
      reason: 'iOS 无法阻止系统截屏，已开启截屏检测与后台内容隐藏',
    });
    const { getByTestId } = renderScreen();
    fireEvent(
      getByTestId('switch.security.screenshotProtection'),
      'valueChange',
      true,
    );

    await waitFor(() =>
      expect(mockToast.info).toHaveBeenCalledWith(
        'iOS 无法阻止系统截屏，已开启截屏检测与后台内容隐藏',
      ),
    );
    expect(mockDispatch).toHaveBeenCalledWith({
      type: expect.stringContaining('settings/updateSettings'),
      payload: expect.objectContaining({
        security: expect.objectContaining({ screenshotProtection: true }),
      }),
    });
  });

  test('原生模块缺失时不开启截屏保护', async () => {
    mockContentProtection.applyScreenshotProtection.mockResolvedValue({
      supported: false,
      applied: false,
      mode: 'none',
      reason: '当前安装包不包含截屏保护原生模块',
    });
    const { getByTestId } = renderScreen();
    fireEvent(
      getByTestId('switch.security.screenshotProtection'),
      'valueChange',
      true,
    );

    await waitFor(() =>
      expect(mockToast.error).toHaveBeenCalledWith(
        '当前安装包不包含截屏保护原生模块',
      ),
    );
    expect(mockDispatch).not.toHaveBeenCalledWith(
      expect.objectContaining({
        payload: expect.objectContaining({
          security: expect.objectContaining({ screenshotProtection: true }),
        }),
      }),
    );
  });

  test('剪贴板保护开关写入设置', () => {
    const { getByTestId } = renderScreen();
    fireEvent(
      getByTestId('switch.security.clipboardProtection'),
      'valueChange',
      true,
    );
    expect(mockDispatch).toHaveBeenCalledWith({
      type: expect.stringContaining('settings/updateSettings'),
      payload: expect.objectContaining({
        security: expect.objectContaining({ clipboardProtection: true }),
      }),
    });
    expect(mockToast.success).toHaveBeenCalledWith('剪贴板保护已开启');
  });

  test('开启水印时补默认文案，输入框可修改', () => {
    const { getByTestId } = renderScreen();
    fireEvent(getByTestId('switch.security.watermark'), 'valueChange', true);

    expect(mockDispatch).toHaveBeenCalledWith({
      type: expect.stringContaining('settings/updateSettings'),
      payload: expect.objectContaining({
        security: expect.objectContaining({
          watermarkEnabled: true,
          watermarkText: '零屿笔记',
        }),
      }),
    });

    mockState.settings.security = {
      ...mockState.settings.security,
      watermarkEnabled: true,
      watermarkText: '零屿笔记',
    };
    const secondRender = renderScreen();
    fireEvent.changeText(
      secondRender.getByTestId('input.security.watermarkText'),
      '内部资料',
    );
    expect(mockDispatch).toHaveBeenLastCalledWith({
      type: expect.stringContaining('settings/updateSettings'),
      payload: expect.objectContaining({
        security: expect.objectContaining({ watermarkText: '内部资料' }),
      }),
    });
  });


  afterEach(() => {
    alertSpy?.mockRestore();
  });


  test('开启数据库加密只写待生效请求，并提示需重启', async () => {
    const { getByTestId } = renderScreen();
    await waitFor(() =>
      expect(getByTestId('switch.security.realmEncryption').props.disabled).toBe(
        false,
      ),
    );

    fireEvent(
      getByTestId('switch.security.realmEncryption'),
      'valueChange',
      true,
    );

    await waitFor(() =>
      expect(mockRealmEncryption.requestRealmEncryption).toHaveBeenCalledTimes(
        1,
      ),
    );
    expect(alertSpy).toHaveBeenCalledWith(
      '加密将在下次启动生效',
      expect.stringContaining('原明文库保留'),
      expect.any(Array),
    );
    expect(getByTestId('switch.security.realmEncryption').props.value).toBe(
      true,
    );
  });

  test('已加密时关闭只写待生效解密请求', async () => {
    mockRealmEncryption.getRealmEncryptionStatus.mockResolvedValue({
      state: 'encrypted',
      available: true,
      enabled: true,
      pending: false,
    });
    const { getByTestId } = renderScreen();
    await waitFor(() =>
      expect(getByTestId('switch.security.realmEncryption').props.value).toBe(
        true,
      ),
    );

    fireEvent(
      getByTestId('switch.security.realmEncryption'),
      'valueChange',
      false,
    );

    await waitFor(() =>
      expect(mockRealmEncryption.requestRealmDecryption).toHaveBeenCalledTimes(
        1,
      ),
    );
    expect(alertSpy).toHaveBeenCalledWith(
      '解密将在下次启动生效',
      expect.stringContaining('新的明文库'),
      expect.any(Array),
    );
  });

  test('待生效加密可被取消，不调用解密', async () => {
    mockRealmEncryption.getRealmEncryptionStatus.mockResolvedValue({
      state: 'pending-enable',
      available: true,
      enabled: false,
      pending: true,
      target: 'encrypted',
    });
    const { getByTestId } = renderScreen();
    await waitFor(() =>
      expect(getByTestId('switch.security.realmEncryption').props.value).toBe(
        true,
      ),
    );

    fireEvent(
      getByTestId('switch.security.realmEncryption'),
      'valueChange',
      false,
    );

    await waitFor(() =>
      expect(
        mockRealmEncryption.cancelRealmEncryptionRequest,
      ).toHaveBeenCalledTimes(1),
    );
    expect(mockRealmEncryption.requestRealmDecryption).not.toHaveBeenCalled();
    expect(mockToast.info).toHaveBeenCalledWith(
      '已取消数据库加密，重启后仍使用明文库',
    );
  });

  test('待生效解密可被取消，保持加密', async () => {
    mockRealmEncryption.getRealmEncryptionStatus.mockResolvedValue({
      state: 'pending-disable',
      available: true,
      enabled: true,
      pending: true,
      target: 'plaintext',
    });
    mockRealmEncryption.cancelRealmEncryptionRequest.mockResolvedValue({
      state: 'encrypted',
      available: true,
      enabled: true,
      pending: false,
    });
    const { getByTestId } = renderScreen();
    await waitFor(() =>
      expect(getByTestId('switch.security.realmEncryption').props.value).toBe(
        true,
      ),
    );

    fireEvent(
      getByTestId('switch.security.realmEncryption'),
      'valueChange',
      true,
    );

    await waitFor(() =>
      expect(
        mockRealmEncryption.cancelRealmEncryptionRequest,
      ).toHaveBeenCalledTimes(1),
    );
    expect(mockToast.info).toHaveBeenCalledWith(
      '已取消解密，数据库保持加密',
    );
  });

  test('Keychain 不可用时禁用数据库加密开关并显示原因', async () => {
    mockRealmEncryption.getRealmEncryptionStatus.mockResolvedValue({
      state: 'unavailable',
      available: false,
      enabled: false,
      pending: false,
      error: '系统 Keychain 不可用，无法读取 Realm 加密状态',
    });
    const { getByTestId, findByTestId } = renderScreen();
    expect(
      await findByTestId('state.security.realmEncryptionError'),
    ).toBeTruthy();
    expect(getByTestId('switch.security.realmEncryption').props.disabled).toBe(
      true,
    );
  });

  test('迁移失败原因显示在设置页', async () => {
    mockRealmEncryption.getRealmEncryptionStatus.mockResolvedValue({
      state: 'pending-enable',
      available: true,
      enabled: false,
      pending: true,
      target: 'encrypted',
      lastError: '磁盘空间不足',
    });
    const { findByText } = renderScreen();
    expect(await findByText('磁盘空间不足')).toBeTruthy();
  });

});
