/**
 * NA-ORG-12：排序控件新增「手动排序」入口。
 *
 * 验证选项可达、选择后回调与持久化；具体排序结果由 manualOrderService
 * 与首页行为测试覆盖。这里不渲染完整首页。
 */
const React = require('react');
const { render, fireEvent } = require('@testing-library/react-native');

// 测试渲染器没有布局，FlatList 不会挂载任何行；这里按 data 直接展开。
const mockRN = require('react-native');
mockRN.FlatList = ({ data = [], renderItem }) => (
  <mockRN.View>
    {data.map((item, index) => (
      <React.Fragment key={item.id || index}>
        {renderItem({ item, index })}
      </React.Fragment>
    ))}
  </mockRN.View>
);

const mockColors = {
  background: '#FFFFFF',
  card: '#F5F5F5',
  text: '#111111',
  textSecondary: '#666666',
  border: '#DDDDDD',
  primary: '#2563EB',
  error: '#DC2626',
};

jest.mock('../../../context/ThemeContext', () => ({
  useTheme: () => ({
    colors: mockColors,
    theme: { colors: mockColors },
    isDarkMode: false,
  }),
}));
jest.mock('../../../utils/hooks/useOrientation', () => ({
  __esModule: true,
  default: () => ({ isLandscape: false, orientation: 'portrait' }),
}));
jest.mock('../../../utils/motion', () => ({
  modalAnimationType: value => value,
}));
jest.mock('../../common/Typography', () => {
  const { Text } = require('react-native');
  return { __esModule: true, Text, Heading: Text, Body: Text, Label: Text, default: { Text } };
});

const mockStore = new Map();
jest.mock('../../../services/database/realmService', () => ({
  __esModule: true,
  default: {
    getRealm: jest.fn(async () => ({
      objects: () => ({
        filtered: (query, key) => (mockStore.has(key) ? [mockStore.get(key)] : []),
      }),
      write: callback => callback(),
      create: (schema, object) => {
        mockStore.set(object.key, object);
        return object;
      },
    })),
  },
}));

const SortControl = require('../SortControl').default;

describe('SortControl 手动排序', () => {
  beforeEach(() => {
    mockStore.clear();
  });

  test('排序面板提供手动排序选项并保存偏好', async () => {
    const onSortChange = jest.fn();
    const { getByTestId } = render(
      <SortControl onSortChange={onSortChange} />,
    );

    fireEvent.press(getByTestId('sortControl.trigger'));
    fireEvent.press(getByTestId('sortControl.option.manual'));

    expect(onSortChange).toHaveBeenCalledWith('manual');
    await new Promise(resolve => setTimeout(resolve, 0));
    expect(mockStore.get('home_sort_preference')).toMatchObject({
      key: 'home_sort_preference',
      value: 'manual',
    });
    expect(mockStore.get('home_sort_preference').created_at).toBeInstanceOf(Date);
    expect(mockStore.get('home_sort_preference').updated_at).toBeInstanceOf(Date);
  });

  test('已保存手动排序时按钮显示对应标签', () => {
    const { getByTestId } = render(
      <SortControl
        initialSortOption="manual"
        onSortChange={jest.fn()}
      />,
    );

    expect(getByTestId('sortControl.trigger').props.accessibilityLabel).toBe(
      '排序方式：手动排序',
    );
  });

  test('切换其他排序时更新同一条偏好记录', async () => {
    const onSortChange = jest.fn();
    const { getByTestId } = render(
      <SortControl initialSortOption="manual" onSortChange={onSortChange} />,
    );
    fireEvent.press(getByTestId('sortControl.trigger'));
    fireEvent.press(getByTestId('sortControl.option.updated_desc'));

    expect(onSortChange).toHaveBeenCalledWith('updated_desc');
    await new Promise(resolve => setTimeout(resolve, 0));
    expect(mockStore.size).toBe(1);
    expect(mockStore.get('home_sort_preference').value).toBe('updated_desc');
  });
});
