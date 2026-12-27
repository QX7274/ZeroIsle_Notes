const React = require('react');
const { render, fireEvent, waitFor } = require('@testing-library/react-native');

// 全局 jestSetup 把 FlatList 设为字符串宿主，这里展开 renderItem 以便断言列表项。
const mockRN = require('react-native');
mockRN.FlatList = ({ data = [], renderItem, keyExtractor, ListEmptyComponent, testID }) => {
  if (!data.length) {
    const empty =
      typeof ListEmptyComponent === 'function'
        ? React.createElement(ListEmptyComponent)
        : ListEmptyComponent;
    return React.createElement('FlatList', { testID }, empty || null);
  }
  return React.createElement(
    'FlatList',
    { testID },
    data.map((item, index) =>
      React.createElement(
        React.Fragment,
        { key: keyExtractor ? keyExtractor(item, index) : index },
        renderItem({ item, index }),
      ),
    ),
  );
};

jest.mock('../../../context/ThemeContext', () => ({
  useTheme: () => ({
    theme: {
      colors: {
        background: '#FFFFFF',
        surface: '#F5F5F5',
        text: '#111111',
        textSecondary: '#666666',
        primary: '#2563EB',
        border: '#DDDDDD',
        error: '#DC2626',
      },
    },
  }),
}));

const CommandPalette = require('../CommandPalette').default;

const commands = [
  {
    id: 'create-text-note',
    title: '新建文本笔记',
    subtitle: '立即创建并打开空白 Markdown 笔记',
    icon: 'create-outline',
    category: 'create',
    action: { type: 'handler', handler: 'createTextNote' },
    keywords: ['new note', '新建'],
    order: 10,
  },
  {
    id: 'settings-theme',
    title: '主题设置',
    subtitle: '切换浅色/深色与主题方案',
    icon: 'color-palette-outline',
    category: 'settings',
    action: { type: 'tab-route', tab: 'Profile', route: 'ThemeSettings' },
    keywords: ['主题', 'theme'],
    order: 20,
  },
];

const renderPalette = (props = {}) => {
  const onClose = jest.fn();
  const onExecute = jest.fn();
  const utils = render(
    React.createElement(CommandPalette, {
      visible: true,
      onClose,
      onExecute,
      commands,
      loadRecent: jest.fn().mockResolvedValue(['settings-theme']),
      recordRecent: jest.fn().mockResolvedValue(['create-text-note']),
      ...props,
    }),
  );
  return { ...utils, onClose, onExecute };
};

describe('CommandPalette', () => {
  test('打开后最近使用置顶，并显示全部命令数量', async () => {
    const { getByTestId, getByText } = renderPalette();
    await waitFor(() => expect(getByText('最近')).toBeTruthy());
    expect(getByTestId('text.commandPalette.count').props.children).toBe('共 2 个命令');
    expect(getByTestId('commandPalette.item.settings-theme')).toBeTruthy();
    expect(getByTestId('commandPalette.item.create-text-note')).toBeTruthy();
  });

  test('输入筛选、点击执行并记录最近使用', async () => {
    const recordRecent = jest.fn().mockResolvedValue(['create-text-note']);
    const { getByTestId, queryByTestId, onExecute, onClose } = renderPalette({ recordRecent });
    fireEvent.changeText(getByTestId('input.commandPalette.search'), '主题');
    expect(getByTestId('text.commandPalette.count').props.children).toBe('找到 1 个命令');
    expect(queryByTestId('commandPalette.item.create-text-note')).toBeNull();
    fireEvent.press(getByTestId('commandPalette.item.settings-theme'));
    expect(onExecute).toHaveBeenCalledWith(expect.objectContaining({ id: 'settings-theme' }));
    expect(onClose).toHaveBeenCalled();
    expect(recordRecent).toHaveBeenCalledWith('settings-theme');
  });

  test('回车执行第一个结果；无结果时展示空态且不执行', async () => {
    const { getByTestId, queryByTestId, onExecute } = renderPalette();
    fireEvent.changeText(getByTestId('input.commandPalette.search'), '新建');
    fireEvent(getByTestId('input.commandPalette.search'), 'submitEditing');
    expect(onExecute).toHaveBeenCalledWith(expect.objectContaining({ id: 'create-text-note' }));

    onExecute.mockClear();
    fireEvent.changeText(getByTestId('input.commandPalette.search'), '不存在的命令');
    expect(getByTestId('state.commandPalette.empty')).toBeTruthy();
    expect(queryByTestId('commandPalette.item.settings-theme')).toBeNull();
    fireEvent(getByTestId('input.commandPalette.search'), 'submitEditing');
    expect(onExecute).not.toHaveBeenCalled();
  });

  test('清空与关闭按钮回调', async () => {
    const { getByTestId, onClose } = renderPalette();
    fireEvent.changeText(getByTestId('input.commandPalette.search'), '主题');
    fireEvent.press(getByTestId('action.commandPalette.clear'));
    expect(getByTestId('text.commandPalette.count').props.children).toBe('共 2 个命令');
    fireEvent.press(getByTestId('action.commandPalette.close'));
    expect(onClose).toHaveBeenCalled();
  });
});
