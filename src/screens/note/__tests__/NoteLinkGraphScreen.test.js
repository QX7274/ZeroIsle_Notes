import React from 'react';
import { render, fireEvent, waitFor } from '@testing-library/react-native';


jest.mock('react-native-svg', () => {
  const ReactLib = require('react');
  const { View, Text } = require('react-native');
  const host = name => ({ children, ...props }) => ReactLib.createElement(View, props, children);
  return {
    __esModule: true,
    default: host('Svg'),
    Svg: host('Svg'),
    G: host('G'),
    Circle: host('Circle'),
    Line: host('Line'),
    Text: ({ children, ...props }) => ReactLib.createElement(Text, props, children),
  };
});

const mockGetRealm = jest.fn();

jest.mock('../../../services/database/realmService', () => ({
  __esModule: true,
  default: { getRealm: (...args) => mockGetRealm(...args) },
}));

jest.mock('../../../context/ThemeContext', () => {
  const colors = {
    background: '#FFFFFF',
    card: '#FFFFFF',
    text: '#111111',
    textSecondary: '#666666',
    primary: '#1D4ED8',
    border: '#DDDDDD',
    warning: '#B45309',
    error: '#DC2626',
    onPrimary: '#FFFFFF',
  };
  return { useTheme: () => ({ theme: { colors }, colors }) };
});

jest.mock('react-native-safe-area-context', () => {
  const ReactLib = require('react');
  const { View } = require('react-native');
  return {
    SafeAreaView: ({ children, ...props }) => ReactLib.createElement(View, props, children),
  };
});

const fakeRealm = {
  objects: () => ({
    filtered: () => [
      { _id: 'n1', title: '项目计划', content: '[[周报]]' },
      { _id: 'n2', title: '周报', content: '参见 [[项目计划]] 与 [[未创建]]' },
      { _id: 'n3', title: '孤立', content: '没有链接' },
    ],
  }),
};

const NoteLinkGraphScreen = require('../NoteLinkGraphScreen').default;

describe('NoteLinkGraphScreen', () => {
  const navigation = { navigate: jest.fn(), goBack: jest.fn() };

  beforeEach(() => {
    jest.clearAllMocks();
    mockGetRealm.mockResolvedValue(fakeRealm);
  });

  test('加载图谱、展示统计/枢纽/未解析/孤立并支持跳转', async () => {
    const { getByTestId } = render(<NoteLinkGraphScreen navigation={navigation} />);
    await waitFor(() => expect(getByTestId('text.linkGraph.stats.notes')).toBeTruthy());
    expect(getByTestId('text.linkGraph.stats.notes').props.children).toBe(3);
    expect(getByTestId('text.linkGraph.stats.edges').props.children).toBe(2);
    expect(getByTestId('text.linkGraph.stats.unresolved').props.children).toBe(1);
    expect(getByTestId('text.linkGraph.stats.orphans').props.children).toBe(1);
    expect(getByTestId('item.linkGraph.hub.n1')).toBeTruthy();
    expect(getByTestId('item.linkGraph.unresolved.0')).toBeTruthy();
    expect(getByTestId('item.linkGraph.orphan.n3')).toBeTruthy();

    fireEvent.press(getByTestId('item.linkGraph.hub.n1'));
    expect(navigation.navigate).toHaveBeenCalledWith('NoteEditor', { noteId: 'n1' });
  });

  test('读取失败展示错误态并重试', async () => {
    mockGetRealm.mockRejectedValueOnce(new Error('Realm 不可用'));
    const { getByTestId } = render(<NoteLinkGraphScreen navigation={navigation} />);
    await waitFor(() => expect(getByTestId('state.linkGraph.error')).toBeTruthy());
    mockGetRealm.mockResolvedValueOnce(fakeRealm);
    fireEvent.press(getByTestId('action.linkGraph.retry'));
    await waitFor(() => expect(getByTestId('text.linkGraph.stats.notes')).toBeTruthy());
  });
});
