/**
 * 触觉反馈封装（NA-UX-14）：轻触/成功/警告/选择映射到 nativeHaptics。
 */
const mockHaptics = {
  impactAsync: jest.fn(() => true),
  notificationAsync: jest.fn(() => true),
  selectionAsync: jest.fn(() => true),
};

jest.mock('../nativeHaptics', () => ({
  __esModule: true,
  default: mockHaptics,
  ImpactFeedbackStyle: { Light: 'light', Medium: 'medium', Heavy: 'heavy' },
  NotificationFeedbackType: {
    Success: 'success',
    Warning: 'warning',
    Error: 'error',
  },
}));

const {
  lightFeedback,
  successFeedback,
  warningFeedback,
  errorFeedback,
  selectionFeedback,
} = require('../haptics');

describe('haptics', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  test('轻触与选择分别走 impact/selection', () => {
    lightFeedback();
    expect(mockHaptics.impactAsync).toHaveBeenCalledWith('light');

    selectionFeedback();
    expect(mockHaptics.selectionAsync).toHaveBeenCalledTimes(1);
  });

  test('成功/警告/错误走 notification 对应类型', () => {
    successFeedback();
    warningFeedback();
    errorFeedback();

    expect(mockHaptics.notificationAsync.mock.calls.map(call => call[0])).toEqual([
      'success',
      'warning',
      'error',
    ]);
  });
});
