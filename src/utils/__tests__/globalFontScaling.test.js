/**
 * NA-UX-09：全局字体缩放上限。
 *
 * 不逐屏扫描固定 fontSize，而是给 RN Text/TextInput 的默认 props 设置
 * `maxFontSizeMultiplier`；显式传入的组件级上限仍然优先。
 */
const {
  applyGlobalFontScaleLimits,
} = require('../globalFontScaling');

const createComponent = defaults => ({defaultProps: defaults});

describe('applyGlobalFontScaleLimits', () => {
  test('给 Text 与 TextInput 写入默认上限并返回组件名', () => {
    const text = createComponent(undefined);
    const textInput = createComponent(undefined);

    const applied = applyGlobalFontScaleLimits({
      textComponent: text,
      textInputComponent: textInput,
    });

    expect(applied).toEqual(['Text', 'TextInput']);
    expect(text.defaultProps.maxFontSizeMultiplier).toBe(1.3);
    expect(textInput.defaultProps.maxFontSizeMultiplier).toBe(1.3);
  });

  test('保留组件已有默认值，不覆盖显式上限', () => {
    const text = createComponent({selectable: true, maxFontSizeMultiplier: 2});
    const textInput = createComponent({maxFontSizeMultiplier: 1.8});

    const applied = applyGlobalFontScaleLimits({
      textComponent: text,
      textInputComponent: textInput,
    });

    expect(applied).toEqual([]);
    expect(text.defaultProps).toEqual({
      selectable: true,
      maxFontSizeMultiplier: 2,
    });
    expect(textInput.defaultProps.maxFontSizeMultiplier).toBe(1.8);
  });

  test('非法上限回退 1.3，重复调用幂等', () => {
    const text = createComponent({});
    const textInput = createComponent({});

    const first = applyGlobalFontScaleLimits({
      textComponent: text,
      textInputComponent: textInput,
      maxMultiplier: Number.NaN,
    });
    const second = applyGlobalFontScaleLimits({
      textComponent: text,
      textInputComponent: textInput,
      maxMultiplier: 2,
    });

    expect(first).toEqual(['Text', 'TextInput']);
    expect(second).toEqual([]);
    expect(text.defaultProps.maxFontSizeMultiplier).toBe(1.3);
    expect(textInput.defaultProps.maxFontSizeMultiplier).toBe(1.3);
  });
});
