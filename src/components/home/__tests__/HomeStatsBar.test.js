/**
 * HomeStatsBar 行为（NA-HOME-23）。
 * 统计条展示三项汇总；无数据/加载失败不渲染；refreshToken 变化会重新统计。
 */

const React = require('react');
const { render, waitFor } = require('@testing-library/react-native');

const mockColors = {
  background: '#FFFFFF',
  card: '#F5F5F5',
  text: '#111111',
  textSecondary: '#666666',
  border: '#DDDDDD',
  warning: '#D97706',
};

jest.mock('../../../context/ThemeContext', () => ({
  useTheme: () => ({
    colors: mockColors,
    theme: { colors: mockColors },
    isDarkMode: false,
  }),
}));

const HomeStatsBar = require('../HomeStatsBar').default;

const stats = {
  noteCount: 12,
  storageBytes: 2048,
  storageLabel: '2.0 KB',
  pendingCount: 3,
};

describe('HomeStatsBar', () => {
  test('展示笔记总数、本地占用与待同步数量', async () => {
    const loadStats = jest.fn(async () => stats);
    const { getByTestId, getByText } = render(
      <HomeStatsBar loadStats={loadStats} />,
    );

    await waitFor(() => getByTestId('stats.home.row'));

    expect(getByText('12 篇笔记')).toBeTruthy();
    expect(getByText('本地 2.0 KB')).toBeTruthy();
    expect(getByText('3 待同步')).toBeTruthy();
    expect(getByTestId('stats.home.row').props.accessibilityLabel).toBe(
      '共 12 篇笔记，本地 2.0 KB，3 待同步',
    );
  });

  test('没有笔记或加载失败时不渲染', async () => {
    const empty = jest.fn(async () => ({ ...stats, noteCount: 0 }));
    const failed = jest.fn(async () => null);

    const first = render(<HomeStatsBar loadStats={empty} />);
    await waitFor(() => expect(empty).toHaveBeenCalled());
    expect(first.queryByTestId('stats.home.row')).toBeNull();

    const second = render(<HomeStatsBar loadStats={failed} />);
    await waitFor(() => expect(failed).toHaveBeenCalled());
    expect(second.queryByTestId('stats.home.row')).toBeNull();
  });

  test('refreshToken 变化时重新统计并更新数字', async () => {
    const loadStats = jest
      .fn()
      .mockResolvedValueOnce(stats)
      .mockResolvedValueOnce({ ...stats, noteCount: 13, pendingCount: 0 });
    const { getByText, rerender } = render(
      <HomeStatsBar loadStats={loadStats} refreshToken={0} />,
    );

    await waitFor(() => getByText('12 篇笔记'));
    rerender(<HomeStatsBar loadStats={loadStats} refreshToken={1} />);

    await waitFor(() => getByText('13 篇笔记'));
    expect(getByText('0 待同步')).toBeTruthy();
    expect(loadStats).toHaveBeenCalledTimes(2);
  });
});
