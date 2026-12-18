/**
 * ToastHelper 懒加载行为：只有真正显示 Toast 时才 require Redux store。
 */
jest.mock('../../../redux/store', () => ({
  __esModule: true,
  default: { dispatch: jest.fn() },
}));
jest.mock('../../../redux/slices/uiSlice', () => ({
  showToast: jest.fn(payload => ({ type: 'ui/showToast', payload })),
}));

import showToast from '../ToastHelper';
import store from '../../../redux/store';
import { showToast as showToastAction } from '../../../redux/slices/uiSlice';

describe('ToastHelper 懒加载（AUD-G-016）', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  test('showToast.success 派发 ui/showToast action', () => {
    showToast.success('已保存');

    expect(showToastAction).toHaveBeenCalledWith({
      message: '已保存',
      type: 'success',
      duration: 3000,
    });
    expect(store.dispatch).toHaveBeenCalledWith({
      type: 'ui/showToast',
      payload: { message: '已保存', type: 'success', duration: 3000 },
    });
  });

  test('showToast.error 使用 error 类型与更长时间', () => {
    showToast.error('失败');

    expect(showToastAction).toHaveBeenCalledWith({
      message: '失败',
      type: 'error',
      duration: 4500,
    });
  });

  test('显式传入 duration 时不被类型默认值覆盖（UX-02）', () => {
    showToast.success('已保存', 6000);

    expect(showToastAction).toHaveBeenCalledWith({
      message: '已保存',
      type: 'success',
      duration: 6000,
    });
  });
});
