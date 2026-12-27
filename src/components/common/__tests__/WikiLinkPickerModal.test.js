const React = require('react');
const { render, fireEvent, waitFor } = require('@testing-library/react-native');

const mockGetRealm = jest.fn();

jest.mock('../../../services/database/realmService', () => ({
  __esModule: true,
  default: {
    getRealm: (...args) => mockGetRealm(...args),
  },
}));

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

const WikiLinkPickerModal = require('../WikiLinkPickerModal').default;

const NOTES = [
  { _id: 'n1', title: '项目计划', tags: ['工作'] },
  { _id: 'n2', title: '周报', tags: [] },
  { _id: 'n3', title: '其他', tags: ['资料'] },
];

const fakeRealm = notes => ({
  objects: () => ({
    filtered: () => notes,
    sorted: () => ({ slice: () => notes }),
    slice: () => notes,
  }),
});

const renderPicker = (props = {}) => {
  const onClose = jest.fn();
  const onSelect = jest.fn();
  const utils = render(
    React.createElement(WikiLinkPickerModal, {
      visible: true,
      onClose,
      onSelect,
      excludeNoteId: 'n2',
      ...props,
    }),
  );
  return { ...utils, onClose, onSelect };
};

describe('WikiLinkPickerModal', () => {
  beforeEach(() => {
    mockGetRealm.mockReset();
    mockGetRealm.mockResolvedValue(fakeRealm(NOTES));
  });

  test('加载笔记、排除当前笔记并支持标题与标签筛选', async () => {
    const { getByTestId, queryByTestId } = renderPicker();
    await waitFor(() => expect(getByTestId('item.wikiLinkPicker.n1')).toBeTruthy());
    expect(queryByTestId('item.wikiLinkPicker.n2')).toBeNull();

    fireEvent.changeText(getByTestId('input.wikiLinkPicker.search'), '资料');
    await waitFor(() => expect(getByTestId('item.wikiLinkPicker.n3')).toBeTruthy());
    expect(queryByTestId('item.wikiLinkPicker.n1')).toBeNull();
  });

  test('选择已有笔记回调标题', async () => {
    const { getByTestId, onSelect, onClose } = renderPicker();
    await waitFor(() => expect(getByTestId('item.wikiLinkPicker.n1')).toBeTruthy());
    fireEvent.press(getByTestId('item.wikiLinkPicker.n1'));
    expect(onSelect).toHaveBeenCalledWith('项目计划');
    // 关闭由父级选择回调处理；组件本身不强行关闭 Modal。
    expect(onClose).not.toHaveBeenCalled();
  });

  test('输入新标题时可创建链接项，且拒绝非法字符', async () => {
    const { getByTestId, queryByTestId, onSelect } = renderPicker();
    await waitFor(() => expect(getByTestId('item.wikiLinkPicker.n1')).toBeTruthy());
    fireEvent.changeText(getByTestId('input.wikiLinkPicker.search'), ' 新主题 ');
    await waitFor(() => expect(getByTestId('item.wikiLinkPicker.create')).toBeTruthy());
    fireEvent.press(getByTestId('item.wikiLinkPicker.create'));
    expect(onSelect).toHaveBeenCalledWith('新主题');

    fireEvent.changeText(getByTestId('input.wikiLinkPicker.search'), 'bad|title');
    await waitFor(() => expect(queryByTestId('item.wikiLinkPicker.create')).toBeNull());
  });

  test('读取失败展示错误空态，不清空弹窗', async () => {
    mockGetRealm.mockRejectedValue(new Error('Realm down'));
    const { getByTestId } = renderPicker();
    await waitFor(() => expect(getByTestId('state.wikiLinkPicker.empty')).toBeTruthy());
    expect(getByTestId('modal.wikiLinkPicker')).toBeTruthy();
  });
});
