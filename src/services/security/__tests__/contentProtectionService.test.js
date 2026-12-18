/**
 * NA-EXT-07：截屏/剪贴板/水印服务契约。
 *
 * 原生模块用注入桩验证参数与平台差异；真实 FLAG_SECURE、UIPasteboard 需要设备，
 * 不在这里伪造真机结论。iOS 必须如实返回 detect，不能写成 prevent。
 */
const {
  DEFAULT_CONTENT_PROTECTION_SETTINGS,
  MAX_WATERMARK_LENGTH,
  normalizeWatermarkText,
  isContentProtectionSupported,
  applyScreenshotProtection,
  clearClipboard,
  subscribeScreenSecurityEvents,
} = require('../contentProtectionService');

describe('contentProtectionService', () => {
  test('默认设置关闭全部保护，水印有默认文案', () => {
    expect(DEFAULT_CONTENT_PROTECTION_SETTINGS).toEqual({
      screenshotProtection: false,
      clipboardProtection: false,
      watermarkEnabled: false,
      watermarkText: '零屿笔记',
    });
  });

  test('水印文字去除换行与首尾空白并限长', () => {
    expect(normalizeWatermarkText('  内部\n资料\t ')).toBe('内部 资料');
    expect(normalizeWatermarkText('零'.repeat(MAX_WATERMARK_LENGTH + 5))).toHaveLength(
      MAX_WATERMARK_LENGTH,
    );
    expect(normalizeWatermarkText(null)).toBe('');
  });

  test('原生模块缺失时明确不支持，不伪装成功', async () => {
    expect(isContentProtectionSupported(null)).toBe(false);
    await expect(
      applyScreenshotProtection(true, { module: null }),
    ).resolves.toEqual({
      supported: false,
      applied: false,
      mode: 'none',
      reason: '当前安装包不包含截屏保护原生模块',
    });
  });

  test('Android 系统级阻止返回 prevent', async () => {
    const module = {
      setScreenshotProtection: jest
        .fn()
        .mockResolvedValue({ applied: true, mode: 'prevent' }),
    };
    const result = await applyScreenshotProtection(true, module);
    expect(module.setScreenshotProtection).toHaveBeenCalledWith(true);
    expect(result).toEqual({
      supported: true,
      applied: true,
      mode: 'prevent',
      reason: '',
    });
  });

  test('iOS 检测模式保留 detect 与说明，不冒充阻止', async () => {
    const module = {
      setScreenshotProtection: jest.fn().mockResolvedValue({
        applied: false,
        mode: 'detect',
        reason: 'iOS 无法阻止系统截屏',
      }),
    };
    const result = await applyScreenshotProtection(true, module);
    expect(result.supported).toBe(true);
    expect(result.applied).toBe(false);
    expect(result.mode).toBe('detect');
    expect(result.reason).toBe('iOS 无法阻止系统截屏');
  });

  test('关闭截屏保护即使模块未返回详情也算完成', async () => {
    const module = { setScreenshotProtection: jest.fn().mockResolvedValue(false) };
    const result = await applyScreenshotProtection(false, module);
    expect(module.setScreenshotProtection).toHaveBeenCalledWith(false);
    expect(result).toMatchObject({ supported: true, mode: 'none' });
  });

  test('清空剪贴板优先走原生模块', async () => {
    const module = { clearClipboard: jest.fn().mockResolvedValue(true) };
    await expect(clearClipboard(module)).resolves.toEqual({
      cleared: true,
      native: true,
    });
    expect(module.clearClipboard).toHaveBeenCalled();
  });

  test('iOS 事件订阅按事件名注册原生监听并可取消', () => {
    const module = {
      addListener: jest.fn(),
      removeListeners: jest.fn(),
    };
    const removeScreenshot = jest.fn();
    const removeCapture = jest.fn();
    const emitter = {
      addListener: jest
        .fn()
        .mockReturnValueOnce({ remove: removeScreenshot })
        .mockReturnValueOnce({ remove: removeCapture }),
    };
    const handlers = {
      onScreenshot: jest.fn(),
      onCaptureChange: jest.fn(),
    };

    const unsubscribe = subscribeScreenSecurityEvents(handlers, {
      module,
      platform: 'ios',
      emitter,
    });
    expect(emitter.addListener).toHaveBeenCalledWith(
      'ScreenSecurityScreenshot',
      handlers.onScreenshot,
    );
    expect(emitter.addListener).toHaveBeenCalledWith(
      'ScreenSecurityCaptureChanged',
      handlers.onCaptureChange,
    );
    unsubscribe();
    expect(removeScreenshot).toHaveBeenCalled();
    expect(removeCapture).toHaveBeenCalled();
  });

  test('Android 不注册截屏事件，模块缺失时返回空函数', () => {
    const module = {
      addListener: jest.fn(),
      removeListeners: jest.fn(),
    };
    expect(
      subscribeScreenSecurityEvents({}, { module, platform: 'android' }),
    ).toEqual(expect.any(Function));
    expect(module.addListener).not.toHaveBeenCalled();
    expect(
      subscribeScreenSecurityEvents({}, { module: null, platform: 'ios' }),
    ).toEqual(expect.any(Function));
  });
});
