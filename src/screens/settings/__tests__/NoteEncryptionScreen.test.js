/**
 * NoteEncryptionScreen：恢复码生成/确认/上传、输入恢复、冲突与错误态。
 * 恢复码只在 pending 卡片显示一次；确认后才调用 commitRecovery。
 */
const React = require('react');
const { Alert } = require('react-native');
const { render, fireEvent, waitFor } = require('@testing-library/react-native');

const mockRecoveryService = {
  getRecoveryStatus: jest.fn(),
  prepareRecovery: jest.fn(),
  commitRecovery: jest.fn(),
  restoreMasterKey: jest.fn(),
};
const mockToast = {
  success: jest.fn(),
  error: jest.fn(),
  warning: jest.fn(),
  info: jest.fn(),
};
const mockClipboard = { setString: jest.fn() };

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
        warning: '#B45309',
        warningBackground: '#FEF3C7',
        success: '#047857',
      },
    },
  }),
}));
jest.mock('react-native-safe-area-context', () => ({
  SafeAreaView: 'SafeAreaView',
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));
jest.mock('../../../components/common/ScreenHeaderBackButton', () => {
  const ReactLocal = require('react');
  const { TouchableOpacity, Text } = require('react-native');
  return {
    __esModule: true,
    default: ({ onPress, testID }) =>
      ReactLocal.createElement(
        TouchableOpacity,
        { onPress, testID },
        ReactLocal.createElement(Text, null, 'back'),
      ),
  };
});
jest.mock('../../../components/common/ToastHelper', () => ({
  showToast: mockToast,
}));
jest.mock('@react-native-clipboard/clipboard', () => mockClipboard);
jest.mock('../../../services/offline/getNotes', () => ({
  resolveLocalOwnerId: jest.fn(async () => 'user-123'),
}));
jest.mock('../../../services/security/noteRecoveryService', () => ({
  getRecoveryStatus: (...args) => mockRecoveryService.getRecoveryStatus(...args),
  prepareRecovery: (...args) => mockRecoveryService.prepareRecovery(...args),
  commitRecovery: (...args) => mockRecoveryService.commitRecovery(...args),
  restoreMasterKey: (...args) => mockRecoveryService.restoreMasterKey(...args),
}));
jest.mock('../../../services/security/noteCryptoService', () => ({
  isRecoveryCryptoAvailable: () => true,
}));

const NoteEncryptionScreen = require('../NoteEncryptionScreen').default;
const { describeRecoveryError } = require('../NoteEncryptionScreen');

const CODE = 'ZR1-000G40-R40M30-E20918-5GR38E-1W8124-GK2GAH-C5RR34-D1P70X-8B';
const BLOB = {
  v: 1,
  alg: 'aes-256-gcm',
  user_id: 'user-123',
  key_id: '+N9dmIUHmsY=',
  version: 1,
  kdf: { name: 'hkdf-sha256', salt: 'AAAAAAAAAAAAAAAAAAAAAA==' },
  nonce: 'AAAAAAAAAAAAAAAA',
  ciphertext: 'A'.repeat(64),
};
const EMPTY_STATUS = {
  localKeyPresent: false,
  localKeyId: null,
  remotePresent: false,
  remote: null,
  remoteVersion: 0,
  remoteKeyId: null,
  keyMatchesRemote: false,
};
const READY_STATUS = {
  localKeyPresent: true,
  localKeyId: '+N9dmIUHmsY=',
  remotePresent: true,
  remote: BLOB,
  remoteVersion: 1,
  remoteKeyId: '+N9dmIUHmsY=',
  keyMatchesRemote: true,
};

const renderScreen = () =>
  render(
    <NoteEncryptionScreen navigation={{ goBack: jest.fn() }} />,
  );

describe('NoteEncryptionScreen', () => {
  let alertSpy;

  beforeEach(() => {
    jest.clearAllMocks();
    alertSpy = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
    mockRecoveryService.getRecoveryStatus.mockResolvedValue(READY_STATUS);
    mockRecoveryService.commitRecovery.mockResolvedValue({
      recovery: BLOB,
      version: 1,
    });
    mockRecoveryService.restoreMasterKey.mockResolvedValue({
      restored: true,
      alreadyPresent: false,
      keyId: '+N9dmIUHmsY=',
      version: 1,
    });
  });

  afterEach(() => {
    alertSpy.mockRestore();
  });

  test('展示本机密钥与恢复记录状态', async () => {
    const { getByTestId, getByText } = renderScreen();
    await waitFor(() =>
      expect(getByTestId('text.noteEncryption.localKeyStatus')).toBeTruthy(),
    );
    expect(getByText('本机已持有笔记密钥')).toBeTruthy();
    expect(getByText('已设置恢复码（第 1 版）')).toBeTruthy();
    expect(getByText('本机密钥与服务端恢复记录一致')).toBeTruthy();
  });

  test('生成恢复码：先展示再确认上传，成功后刷新状态', async () => {
    mockRecoveryService.getRecoveryStatus
      .mockResolvedValueOnce(EMPTY_STATUS)
      .mockResolvedValueOnce(READY_STATUS);
    mockRecoveryService.prepareRecovery.mockResolvedValue({
      recoveryCode: CODE,
      recovery: BLOB,
      expectedVersion: 0,
      version: 1,
      keyId: '+N9dmIUHmsY=',
    });
    const { getByTestId, queryByTestId, getByText } = renderScreen();
    await waitFor(() => expect(getByTestId('action.noteEncryption.generate')).toBeTruthy());

    fireEvent.press(getByTestId('action.noteEncryption.generate'));
    await waitFor(() => expect(getByTestId('text.noteEncryption.code')).toBeTruthy());
    expect(getByText(CODE)).toBeTruthy();
    expect(mockRecoveryService.prepareRecovery).toHaveBeenCalledWith({
      userId: 'user-123',
      scope: 'user-123',
      expectedVersion: 0,
    });
    expect(mockRecoveryService.commitRecovery).not.toHaveBeenCalled();

    fireEvent.press(getByTestId('action.noteEncryption.copy'));
    expect(mockClipboard.setString).toHaveBeenCalledWith(CODE);

    fireEvent.press(getByTestId('action.noteEncryption.confirmSaved'));
    await waitFor(() =>
      expect(mockRecoveryService.commitRecovery).toHaveBeenCalledWith({
        recovery: BLOB,
        expectedVersion: 0,
      }),
    );
    await waitFor(() =>
      expect(queryByTestId('text.noteEncryption.code')).toBeNull(),
    );
    expect(mockToast.success).toHaveBeenCalledWith('恢复码已生效，请妥善保管');
    expect(mockRecoveryService.getRecoveryStatus).toHaveBeenCalledTimes(2);
  });

  test('上传失败时保留恢复码并可重试', async () => {
    mockRecoveryService.getRecoveryStatus.mockResolvedValue(EMPTY_STATUS);
    mockRecoveryService.prepareRecovery.mockResolvedValue({
      recoveryCode: CODE,
      recovery: BLOB,
      expectedVersion: 0,
      version: 1,
      keyId: '+N9dmIUHmsY=',
    });
    mockRecoveryService.commitRecovery.mockRejectedValueOnce(
      Object.assign(new Error('网络连接失败，请检查网络设置'), { code: 'NETWORK' }),
    );
    const { getByTestId, getByText } = renderScreen();
    await waitFor(() => expect(getByTestId('action.noteEncryption.generate')).toBeTruthy());
    fireEvent.press(getByTestId('action.noteEncryption.generate'));
    await waitFor(() => expect(getByTestId('text.noteEncryption.code')).toBeTruthy());

    fireEvent.press(getByTestId('action.noteEncryption.confirmSaved'));
    await waitFor(() =>
      expect(getByTestId('text.noteEncryption.actionError')).toBeTruthy(),
    );
    expect(getByTestId('text.noteEncryption.code')).toBeTruthy();
    expect(getByText(CODE)).toBeTruthy();

    mockRecoveryService.commitRecovery.mockResolvedValueOnce({
      recovery: BLOB,
      version: 1,
    });
    mockRecoveryService.getRecoveryStatus.mockResolvedValueOnce(READY_STATUS);
    fireEvent.press(getByTestId('action.noteEncryption.confirmSaved'));
    await waitFor(() =>
      expect(mockRecoveryService.commitRecovery).toHaveBeenCalledTimes(2),
    );
  });

  test('取消丢弃恢复码需确认，确认后不再显示且不上传', async () => {
    mockRecoveryService.getRecoveryStatus.mockResolvedValue(EMPTY_STATUS);
    mockRecoveryService.prepareRecovery.mockResolvedValue({
      recoveryCode: CODE,
      recovery: BLOB,
      expectedVersion: 0,
      version: 1,
    });
    const { getByTestId, queryByTestId } = renderScreen();
    await waitFor(() => expect(getByTestId('action.noteEncryption.generate')).toBeTruthy());
    fireEvent.press(getByTestId('action.noteEncryption.generate'));
    await waitFor(() => expect(getByTestId('text.noteEncryption.code')).toBeTruthy());

    fireEvent.press(getByTestId('action.noteEncryption.cancelCode'));
    expect(alertSpy).toHaveBeenCalledTimes(1);
    const buttons = alertSpy.mock.calls[0][2];
    const discard = buttons.find(button => button.text === '丢弃');
    discard.onPress();
    await waitFor(() =>
      expect(queryByTestId('text.noteEncryption.code')).toBeNull(),
    );
    expect(mockRecoveryService.commitRecovery).not.toHaveBeenCalled();
  });

  test('输入恢复码恢复密钥：调用服务并显示成功提示', async () => {
    mockRecoveryService.getRecoveryStatus
      .mockResolvedValueOnce(EMPTY_STATUS)
      .mockResolvedValueOnce(READY_STATUS);
    const { getByTestId } = renderScreen();
    await waitFor(() =>
      expect(getByTestId('input.noteEncryption.recoveryCode')).toBeTruthy(),
    );

    fireEvent.changeText(
      getByTestId('input.noteEncryption.recoveryCode'),
      CODE.toLowerCase(),
    );
    fireEvent.press(getByTestId('action.noteEncryption.restore'));
    await waitFor(() =>
      expect(mockRecoveryService.restoreMasterKey).toHaveBeenCalledWith({
        code: CODE.toLowerCase(),
        userId: 'user-123',
        scope: 'user-123',
      }),
    );
    await waitFor(() =>
      expect(getByTestId('text.noteEncryption.restoreSuccess')).toBeTruthy(),
    );
  });

  test('恢复错误映射为中文提示且保留输入；空输入本地拦截', async () => {
    mockRecoveryService.getRecoveryStatus.mockResolvedValue(EMPTY_STATUS);
    const { getByTestId, getByText } = renderScreen();
    await waitFor(() =>
      expect(getByTestId('action.noteEncryption.restore')).toBeTruthy(),
    );

    fireEvent.press(getByTestId('action.noteEncryption.restore'));
    await waitFor(() =>
      expect(getByTestId('text.noteEncryption.restoreError')).toBeTruthy(),
    );
    expect(getByText('请输入恢复码')).toBeTruthy();
    expect(mockRecoveryService.restoreMasterKey).not.toHaveBeenCalled();

    mockRecoveryService.restoreMasterKey.mockRejectedValueOnce(
      Object.assign(new Error('boom'), { code: 'RECOVERY_CODE_REJECTED' }),
    );
    fireEvent.changeText(getByTestId('input.noteEncryption.recoveryCode'), CODE);
    fireEvent.press(getByTestId('action.noteEncryption.restore'));
    await waitFor(() =>
      expect(getByText('恢复码不正确或恢复记录已损坏')).toBeTruthy(),
    );
    expect(getByTestId('input.noteEncryption.recoveryCode').props.value).toBe(CODE);
  });

  test('本机密钥与服务端不一致时显示警告且禁止重新生成', async () => {
    mockRecoveryService.getRecoveryStatus.mockResolvedValue({
      ...READY_STATUS,
      localKeyId: 'AAAAAAAAAAA=',
      keyMatchesRemote: false,
    });
    const { getByTestId, queryByTestId } = renderScreen();
    await waitFor(() =>
      expect(getByTestId('text.noteEncryption.keyMismatch')).toBeTruthy(),
    );
    expect(getByTestId('action.noteEncryption.generate').props.disabled).toBe(true);
    expect(queryByTestId('text.noteEncryption.code')).toBeNull();
  });

  test('加载失败可重试', async () => {
    mockRecoveryService.getRecoveryStatus
      .mockRejectedValueOnce({ code: 'NOTE_KEY_UNAVAILABLE' })
      .mockResolvedValueOnce(READY_STATUS);
    const { getByTestId, getByText } = renderScreen();
    await waitFor(() =>
      expect(getByTestId('text.noteEncryption.loadError')).toBeTruthy(),
    );
    expect(
      getByText('本机 Keychain/Keystore 不可用，无法读取或保存笔记密钥'),
    ).toBeTruthy();
    fireEvent.press(getByTestId('action.noteEncryption.retryLoad'));
    await waitFor(() =>
      expect(getByTestId('action.noteEncryption.generate')).toBeTruthy(),
    );
  });

  test('describeRecoveryError 优先使用已知错误码', () => {
    expect(
      describeRecoveryError(
        { code: 'RECOVERY_CODE_CHECKSUM_MISMATCH', message: 'raw' },
        'fallback',
      ),
    ).toBe('恢复码校验失败，请检查是否抄错');
    expect(describeRecoveryError(new Error('自定义'), 'fallback')).toBe('自定义');
    expect(describeRecoveryError({}, 'fallback')).toBe('fallback');
  });
});
