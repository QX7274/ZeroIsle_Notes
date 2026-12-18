/**
 * 全局字体缩放上限（NA-UX-09）。
 *
 * 笔记域大量文本使用固定 `fontSize/lineHeight`，系统字体放大到 1.5–2 倍时，
 * 长标题、工具栏和两列布局会重叠。逐屏补 `maxFontSizeMultiplier` 容易漏，
 * 这里给 RN 的 `Text` / `TextInput` 设置默认上限；组件上显式传入的值仍然优先。
 *
 * 说明：
 * - 只补默认值，不覆盖组件已有的 `defaultProps.maxFontSizeMultiplier`；
 * - 上限沿用 `responsiveLayout.MAX_FONT_SIZE_MULTIPLIER`（1.3），与已接入的
 *   编辑器、版本抽屉、DiffView 等保持一致；
 * - 仍有少量组件通过 style/自定义渲染绕过 RN Text，本函数不改变其行为。
 */
import { Text, TextInput } from 'react-native';
import { MAX_FONT_SIZE_MULTIPLIER } from './responsiveLayout';

const isComponentLike = component =>
  (typeof component === 'function' || typeof component === 'object') &&
  component !== null;

const applyToComponent = (component, name, maxMultiplier, applied) => {
  if (!isComponentLike(component)) {
    return;
  }
  const existingDefaults = component.defaultProps || {};
  if (existingDefaults.maxFontSizeMultiplier != null) {
    return;
  }
  component.defaultProps = {
    ...existingDefaults,
    maxFontSizeMultiplier: maxMultiplier,
  };
  applied.push(name);
};

/**
 * 安装全局字体缩放上限。幂等；重复调用不会重复改写。
 *
 * @param {Object} [options]
 * @param {*} [options.textComponent]      便于测试注入，默认 RN Text
 * @param {*} [options.textInputComponent] 便于测试注入，默认 RN TextInput
 * @param {number} [options.maxMultiplier]  上限，非法值回退 1.3
 * @returns {Array<string>} 本次实际写入默认值的组件名
 */
export const applyGlobalFontScaleLimits = (options = {}) => {
  const {
    textComponent = Text,
    textInputComponent = TextInput,
    maxMultiplier = MAX_FONT_SIZE_MULTIPLIER,
  } = options;

  const numeric = Number(maxMultiplier);
  const safeMax =
    Number.isFinite(numeric) && numeric >= 1
      ? numeric
      : MAX_FONT_SIZE_MULTIPLIER;

  const applied = [];
  applyToComponent(textComponent, 'Text', safeMax, applied);
  applyToComponent(textInputComponent, 'TextInput', safeMax, applied);
  return applied;
};

export default { applyGlobalFontScaleLimits };
