/**
 * ScreenUtils 原生模块桥接
 *
 * 提供了访问原生屏幕工具（如颜色拾取器）的功能
 */

import { NativeModules } from 'react-native';

const { ScreenUtils } = NativeModules;

/**
 * ScreenUtils 是否真的具备取色能力。
 *
 * 为什么需要显式探测而不是按平台写死：两端现在都有实现
 * （iOS 的 ios/ScreenUtils.m、Android 的 android/.../ScreenUtilsModule.java，
 * 模块名与 pickColor 方法名两端一致），但原生模块的可用性仍可能因
 * 模块未注册成功 / 老版本包 / 未来新增平台而变化。判据只认
 * 「模块存在且导出了 pickColor 函数」，因此某一端暂时缺失时不会崩，
 * 补上之后前端也无需改动即自动可用（而不是按 Platform.OS 写死）。
 */
const isPickColorAvailable = () => !!(ScreenUtils && typeof ScreenUtils.pickColor === 'function');

/**
 * 屏幕颜色拾取器
 *
 * @returns {Promise<string|null>} - 返回用户选择的十六进制颜色值；能力缺失时返回 null
 */
const pickColor = async () => {
  if (!isPickColorAvailable()) {
    // 不抛错、不弹窗：能力缺失是「已知的平台差异」，由 UI 层按 accessible 降级呈现。
    return null;
  }

  try {
    const color = await ScreenUtils.pickColor();
    return color;
  } catch (error) {
    console.warn('颜色拾取失败或被取消:', error);
    return null;
  }
};

export default {
  isPickColorAvailable,
  pickColor,
};

