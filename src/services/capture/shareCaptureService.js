/**
 * 系统分享文本捕获（Android ACTION_SEND → 闪念速记）。
 *
 * Android 原生 ShareCaptureModule 把其他应用分享的 text/plain 缓存在内存中，
 * 并提供 `getPendingText` + `ShareCaptureReceived` 事件；JS 在 App 启动/恢复时
 * 拉取，在运行时监听事件，统一交给闪念速记弹窗。
 * 模块缺失（iOS/旧安装包/测试环境）时全部安全降级为空操作。
 */
import { NativeModules, NativeEventEmitter } from 'react-native';

export const SHARE_CAPTURE_EVENT = 'ShareCaptureReceived';
export const MAX_SHARED_TEXT_LENGTH = 10000;

export const normalizeSharedText = value => {
  if (value === null || value === undefined) {
    return null;
  }
  const text = String(value).replace(/\r\n?/g, '\n').trim();
  if (!text) {
    return null;
  }
  return text.slice(0, MAX_SHARED_TEXT_LENGTH);
};

const getDefaultModule = () => {
  try {
    return NativeModules && NativeModules.ShareCaptureModule
      ? NativeModules.ShareCaptureModule
      : null;
  } catch (error) {
    return null;
  }
};

export const isShareCaptureAvailable = (...args) => {
  const nativeModule = args[0] === undefined ? getDefaultModule() : args[0];
  return Boolean(
    nativeModule &&
      typeof nativeModule.getPendingText === 'function' &&
      typeof nativeModule.addListener === 'function',
  );
};

/**
 * 拉取并清空原生暂存的分享文本；无内容/模块不可用返回 null。
 */
export const consumePendingSharedText = async (...args) => {
  const nativeModule = args[0] === undefined ? getDefaultModule() : args[0];
  if (!nativeModule || typeof nativeModule.getPendingText !== 'function') {
    return null;
  }
  try {
    const value = await Promise.resolve(nativeModule.getPendingText());
    return normalizeSharedText(value);
  } catch (error) {
    return null;
  }
};

/**
 * 订阅运行期分享事件，返回取消函数。
 * @param {(text: string) => void} listener
 * @param {{nativeModule?: Object, EventEmitterClass?: Function}} [options]
 */
export const subscribeShareCapture = (listener, options = {}) => {
  if (typeof listener !== 'function') {
    return () => {};
  }
  const nativeModule =
    options.nativeModule === undefined ? getDefaultModule() : options.nativeModule;
  if (!isShareCaptureAvailable(nativeModule)) {
    return () => {};
  }
  try {
    const Emitter = options.EventEmitterClass || NativeEventEmitter;
    if (typeof Emitter !== 'function') {
      return () => {};
    }
    const emitter = new Emitter(nativeModule);
    const subscription = emitter.addListener(SHARE_CAPTURE_EVENT, payload => {
      const text = normalizeSharedText(payload);
      if (text) {
        listener(text);
      }
    });
    return () => {
      try {
        if (subscription && typeof subscription.remove === 'function') {
          subscription.remove();
        }
      } catch (error) {
        // 忽略取消订阅异常。
      }
    };
  } catch (error) {
    return () => {};
  }
};

export default {
  SHARE_CAPTURE_EVENT,
  MAX_SHARED_TEXT_LENGTH,
  normalizeSharedText,
  isShareCaptureAvailable,
  consumePendingSharedText,
  subscribeShareCapture,
};
