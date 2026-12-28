import React from 'react';
import { render, fireEvent, waitFor } from '@testing-library/react-native';

const mockLoad = jest.fn();
const mockSave = jest.fn();
const mockUpsert = jest.fn();

jest.mock('../../../services/commands/customCommands', () => ({
  CUSTOM_COMMAND_ACTION_TYPES: {
    template: '新建笔记模板',
    search: '打开搜索（预填关键词）',
  },
  loadCustomCommandRecords: (...args) => mockLoad(...args),
  saveCustomCommandRecords: (...args) => mockSave(...args),
  upsertCustomCommandRecord: (...args) => mockUpsert(...args),
  removeCustomCommandRecord: (records, id) => records.filter(item => item.id !== id),
}));

jest.mock('../../../components/common/ToastHelper', () => ({
  showToast: { success: jest.fn(), error: jest.fn(), info: jest.fn(), warning: jest.fn() },
}));

jest.mock('../../../context/ThemeContext', () => {
  const colors = {
    background: '#FFFFFF',
    card: '#FFFFFF',
    text: '#111111',
    textSecondary: '#666666',
    primary: '#1D4ED8',
    border: '#DDDDDD',
    error: '#DC2626',
    onPrimary: '#FFFFFF',
  };
  return { useTheme: () => ({ theme: { colors }, colors }) };
});

jest.mock('react-native-safe-area-context', () => {
  const ReactLib = require('react');
  const { View } = require('react-native');
  return { SafeAreaView: ({ children, ...props }) => ReactLib.createElement(View, props, children) };
});

const CommandSettingsScreen = require('../CommandSettingsScreen').default;

describe('CommandSettingsScreen', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockLoad.mockResolvedValue([]);
    mockSave.mockResolvedValue(true);
    mockUpsert.mockImplementation(records => ({
      records: [...records, { id: 'new-id', title: '新命令' }],
      record: { id: 'new-id', title: '新命令' },
      updated: false,
    }));
  });

  test('可创建搜索类型命令并提交 actionType/query', async () => {
    const { getByTestId } = render(<CommandSettingsScreen navigation={{ goBack: jest.fn() }} />);
    await waitFor(() => expect(getByTestId('state.commandSettings.empty')).toBeTruthy());
    fireEvent.press(getByTestId('action.commandSettings.actionType.search'));
    expect(getByTestId('input.commandSettings.query')).toBeTruthy();
    fireEvent.changeText(getByTestId('input.commandSettings.title'), '查找周报');
    fireEvent.changeText(getByTestId('input.commandSettings.query'), '周报');
    fireEvent.press(getByTestId('action.commandSettings.save'));
    await waitFor(() =>
      expect(mockUpsert).toHaveBeenCalledWith(
        [],
        expect.objectContaining({
          title: '查找周报',
          actionType: 'search',
          query: '周报',
        }),
        undefined,
      ),
    );
    expect(mockSave).toHaveBeenCalled();
  });

  test('模板类型展示内容输入与实时预览', async () => {
    const { getByTestId, queryByTestId } = render(
      <CommandSettingsScreen navigation={{ goBack: jest.fn() }} />,
    );
    await waitFor(() => expect(getByTestId('state.commandSettings.empty')).toBeTruthy());
    expect(getByTestId('input.commandSettings.content')).toBeTruthy();
    expect(queryByTestId('input.commandSettings.query')).toBeNull();
    fireEvent.changeText(getByTestId('input.commandSettings.title'), '周报模板');
    fireEvent.changeText(getByTestId('input.commandSettings.content'), '# {{title}} {{date}}');
    expect(getByTestId('state.commandSettings.preview')).toBeTruthy();
  });
});
