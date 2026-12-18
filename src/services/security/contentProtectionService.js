/**
 * 截图 / 剪贴板 / 水印内容保护（NA-EXT-07）。
 *
 * 平台能力不同，不能把同一句「已保护」套到两端：
 * - Android：`FLAG_SECURE` 真正阻止截屏、录屏和任务切换器预览；
 * - iOS：系统不提供阻止截屏的公开 API，只能检测截屏/录屏并配合 JS 隐私遮罩隐藏
 *   后台预览，因此返回 `mode: "detect"`；
 * - 剪贴板：按设置只清空，不读取原内容；
 * - 原生模块缺失（旧安装包/测试环境）时返回明确的不支持结果，不伪装成功。
 *
 * 注入 `options.module` 只用于测试，生产始终走 `NativeModules.ScreenSecurity`。
 */
import { NativeEventEmitter, NativeModules, Platform } from 'react-native';

export const DEFAULT_CONTENT_PROTECTION_SETTINGS = Object.freeze({
  screenshotProtection: false,
  clipboardProtection: false,
  watermarkEnabled: false,
  watermarkText: '零屿笔记',
});

export const MAX_WATERMARK_LENGTH = 30;

export const resolveScreenSecurityModule = () => NativeModules.ScreenSecurity;

const getModule = moduleOverride =>
  moduleOverride === undefined
    ? resolveScreenSecurityModule()
    : moduleOverride;

export const normalizeWatermarkText = value =>
  String(value == null ? '' : value)
    .replace(/[\r\n\t]+/g, ' ')
    .trim()
    .slice(0, MAX_WATERMARK_LENGTH);

export const isContentProtectionSupported = (moduleOverride = undefined) => {
  const module = getModule(moduleOverride);
  return Boolean(
    module && typeof module.setScreenshotProtection === 'function',
  );
};

/**
 * 切换截屏保护。返回 `{supported, applied, mode, reason}`：
 * - mode=prevent：系统级阻止（Android）；
 * - mode=detect：只能检测与提醒（iOS）；
 * - supported=false：当前安装包没有原生模块。
 */
export const applyScreenshotProtection = async (
  enabled,
  moduleOverride = undefined,
) => {
  const module = getModule(moduleOverride);
  if (!module || typeof module.setScreenshotProtection !== 'function') {
    return {
      supported: false,
      applied: false,
      mode: 'none',
      reason: '当前安装包不包含截屏保护原生模块',
    };
  }
  if (!enabled) {
    await module.setScreenshotProtection(false);
    return {supported: true, applied: true, mode: 'none', reason: ''};
  }
  const raw = await module.setScreenshotProtection(true);
  const applied = raw === true || raw?.applied === true;
  const mode = raw?.mode === 'detect' ? 'detect' : applied ? 'prevent' : 'none';
  return {
    supported: true,
    applied,
    mode,
    reason: raw?.reason || '',
  };
};

/**
 * 清空系统剪贴板。优先走原生模块；缺失时退回 RN 剪贴板写入空串。
 * 返回 `{cleared, native}`，失败不抛错以免阻断应用进入后台。
 */
export const clearClipboard = async (moduleOverride = undefined) => {
  const module = getModule(moduleOverride);
  if (module && typeof module.clearClipboard === 'function') {
    try {
      await module.clearClipboard();
      return {cleared: true, native: true};
    } catch (error) {
      console.warn('[contentProtection] 原生清空剪贴板失败:', error);
    }
  }
  try {
    const {Clipboard} = require('../../platform');
    await Clipboard.copy('');
    return {cleared: true, native: false};
  } catch (error) {
    console.warn('[contentProtection] 清空剪贴板失败:', error);
    return {cleared: false, native: false};
  }
};

/**
 * 订阅 iOS 截屏/录屏事件。Android 的 FLAG_SECURE 已阻止捕获，不需要事件。
 * 返回取消订阅函数；模块或事件能力缺失时返回空函数。
 */
export const subscribeScreenSecurityEvents = (handlers = {}, options = {}) => {
  const platform = options.platform || Platform.OS;
  if (platform !== 'ios') {
    return () => {};
  }
  const module = getModule(options.module);
  if (!module || typeof module.addListener !== 'function') {
    return () => {};
  }
  let emitter;
  try {
    emitter = options.emitter || new NativeEventEmitter(module);
  } catch (error) {
    console.warn('[contentProtection] 订阅截屏事件失败:', error);
    return () => {};
  }
  const subscriptions = [];
  if (typeof handlers.onScreenshot === 'function') {
    subscriptions.push(
      emitter.addListener('ScreenSecurityScreenshot', handlers.onScreenshot),
    );
  }
  if (typeof handlers.onCaptureChange === 'function') {
    subscriptions.push(
      emitter.addListener(
        'ScreenSecurityCaptureChanged',
        handlers.onCaptureChange,
      ),
    );
  }
  return () => {
    subscriptions.forEach(subscription => {
      try {
        subscription.remove();
      } catch {
        // 取消订阅失败不影响页面卸载。
      }
    });
  };
};

export default {
  DEFAULT_CONTENT_PROTECTION_SETTINGS,
  MAX_WATERMARK_LENGTH,
  resolveScreenSecurityModule,
  normalizeWatermarkText,
  isContentProtectionSupported,
  applyScreenshotProtection,
  clearClipboard,
  subscribeScreenSecurityEvents,
};
