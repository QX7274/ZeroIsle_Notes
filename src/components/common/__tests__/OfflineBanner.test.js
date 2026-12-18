/**
 * 笔记域离线状态条（NA-UX-12）。
 * 在线不渲染；离线显示固定提示并带 alert/live region 无障碍语义。
 */
const React = require('react');
const { render } = require('@testing-library/react-native');
const OfflineBanner = require('../OfflineBanner').default;
const { OFFLINE_BANNER_TEXT } = require('../OfflineBanner');
const useNetworkStatus = require('../../../hooks/useNetworkStatus').default;

jest.mock('../../../hooks/useNetworkStatus', () => ({
  __esModule: true,
  default: jest.fn(),
}));

const setNetwork = isOnline => {
  useNetworkStatus.mockReturnValue({ isOnline, isConnected: isOnline });
};

describe('OfflineBanner', () => {
  beforeEach(() => {
    useNetworkStatus.mockReset();
  });

  test('在线时不渲染任何内容', () => {
    setNetwork(true);
    const { toJSON } = render(<OfflineBanner />);
    expect(toJSON()).toBeNull();
  });

  test('离线时显示提示与状态锚点', () => {
    setNetwork(false);
    const { getByText, getByTestId, getByLabelText } = render(<OfflineBanner />);

    expect(getByText(OFFLINE_BANNER_TEXT)).toBeTruthy();
    expect(getByTestId('banner.offline')).toBeTruthy();
    expect(getByLabelText(OFFLINE_BANNER_TEXT)).toBeTruthy();
  });

  test('支持调用方覆盖文案与 testID', () => {
    setNetwork(false);
    const { getByText, getByTestId } = render(
      <OfflineBanner text="离线中" testID="banner.custom.offline" />,
    );

    expect(getByText('离线中')).toBeTruthy();
    expect(getByTestId('banner.custom.offline')).toBeTruthy();
  });

  test('网络恢复后重新渲染为在线时不显示', () => {
    setNetwork(false);
    const { rerender, queryByTestId } = render(<OfflineBanner />);
    expect(queryByTestId('banner.offline')).toBeTruthy();

    setNetwork(true);
    rerender(<OfflineBanner />);
    expect(queryByTestId('banner.offline')).toBeNull();
  });
});
