/**
 * Toast 状态时长（UX-02）：调用方时长必须进入 Redux，非法值回退 3000ms。
 */
import reducer, { showToast, hideToast } from '../uiSlice';

describe('uiSlice toast duration', () => {
  test('初始 toast 带有默认时长', () => {
    const state = reducer(undefined, { type: '@@init' });

    expect(state.toast).toEqual({
      visible: false,
      message: '',
      type: 'info',
      duration: 3000,
    });
  });

  test('showToast 保留调用方时长与类型', () => {
    const state = reducer(
      undefined,
      showToast({ message: '已保存', type: 'success', duration: 4500 }),
    );

    expect(state.toast).toMatchObject({
      visible: true,
      message: '已保存',
      type: 'success',
      duration: 4500,
    });
  });

  test('缺少/非法时长回退 3000，非法类型回退 info', () => {
    const missing = reducer(undefined, showToast({ message: '提示' }));
    expect(missing.toast).toMatchObject({ type: 'info', duration: 3000 });

    const invalid = reducer(
      undefined,
      showToast({ message: '提示', type: 'unknown', duration: -1 }),
    );
    expect(invalid.toast).toMatchObject({ type: 'info', duration: 3000 });
  });

  test('hideToast 只改变可见性，保留消息内容', () => {
    const shown = reducer(
      undefined,
      showToast({ message: '提示', type: 'info', duration: 3000 }),
    );
    const hidden = reducer(shown, hideToast());

    expect(hidden.toast.visible).toBe(false);
    expect(hidden.toast.message).toBe('提示');
  });
});
