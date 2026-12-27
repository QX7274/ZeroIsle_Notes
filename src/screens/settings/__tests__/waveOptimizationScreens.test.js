import React from 'react';
import { Alert } from 'react-native';
import { render, fireEvent, waitFor } from '@testing-library/react-native';

const mockLoadTemplate = jest.fn();
const mockSaveTemplate = jest.fn();
const mockResetTemplate = jest.fn();
const mockExport = jest.fn();
const mockImportDoc = jest.fn();
const mockImportZip = jest.fn();
const mockImportMd = jest.fn();

jest.mock('../../../services/notes/dailyNoteService', () => ({
  DEFAULT_DAILY_NOTE_TEMPLATE: '# 默认\n{{quickHeading}}',
  loadDailyNoteTemplate: (...args) => mockLoadTemplate(...args),
  saveDailyNoteTemplate: (...args) => mockSaveTemplate(...args),
  resetDailyNoteTemplate: (...args) => mockResetTemplate(...args),
  renderDailyNoteTemplate: template => `PREVIEW:${template}`,
}));

jest.mock('../../../services/backup/noteArchiveService', () => ({
  exportLibraryArchive: (...args) => mockExport(...args),
  importLibraryDocument: (...args) => mockImportDoc(...args),
  importZipArchive: (...args) => mockImportZip(...args),
  importMarkdownEntries: (...args) => mockImportMd(...args),
  deriveMarkdownTitle: (name, content) => name.replace(/\.[^.]+$/, '') || content,
}));

jest.mock('../../../components/common/ToastHelper', () => ({
  showToast: { success: jest.fn(), error: jest.fn(), info: jest.fn() },
}));

jest.mock('../../../context/ThemeContext', () => {
  const colors = {
    background: '#F3F8FF',
    card: '#FFFFFF',
    text: '#111111',
    textSecondary: '#666666',
    primary: '#1D4ED8',
    border: '#DDDDDD',
    error: '#DC2626',
    success: '#16A34A',
    onPrimary: '#FFFFFF',
  };
  return { useTheme: () => ({ theme: { colors }, colors }) };
});

jest.mock('react-native-safe-area-context', () => {
  const ReactLib = require('react');
  const { View } = require('react-native');
  return {
    SafeAreaView: ({ children, ...props }) => ReactLib.createElement(View, props, children),
    useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
  };
});

jest.mock('react-native-document-picker', () => ({
  __esModule: true,
  default: {
    pick: jest.fn(),
    isCancel: jest.fn(() => false),
    types: { allFiles: '*/*' },
  },
}));

jest.mock('react-native-fs', () => ({
  __esModule: true,
  default: {
    readFile: jest.fn(),
    DocumentDirectoryPath: '/docs',
  },
}));

const TemplateSettingsScreen = require('../TemplateSettingsScreen').default;
const DataPortabilityScreen = require('../DataPortabilityScreen').default;

const navigation = { goBack: jest.fn() };

describe('TemplateSettingsScreen', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockLoadTemplate.mockResolvedValue('# 默认\n{{quickHeading}}');
    mockSaveTemplate.mockResolvedValue(true);
    mockResetTemplate.mockResolvedValue(true);
  });

  test('加载模板、插入变量、保存与恢复默认', async () => {
    const { getByTestId } = render(<TemplateSettingsScreen navigation={navigation} />);
    await waitFor(() =>
      expect(getByTestId('input.templateSettings.content').props.value).toBe('# 默认\n{{quickHeading}}'),
    );
    expect(getByTestId('text.templateSettings.preview').props.children).toContain('PREVIEW:');

    fireEvent.press(getByTestId('action.templateSettings.insert.date'));
    const appended = getByTestId('input.templateSettings.content').props.value;
    expect(appended).toContain('{{date}}');

    fireEvent.press(getByTestId('action.templateSettings.save'));
    await waitFor(() => expect(mockSaveTemplate).toHaveBeenCalledWith(appended));
    expect(getByTestId('state.templateSettings.saved')).toBeTruthy();

    fireEvent.press(getByTestId('action.templateSettings.reset'));
    await waitFor(() => expect(mockResetTemplate).toHaveBeenCalled());
    expect(getByTestId('input.templateSettings.content').props.value).toBe('# 默认\n{{quickHeading}}');
  });

  test('保存失败时展示错误', async () => {
    mockSaveTemplate.mockRejectedValueOnce(new Error('保存失败：磁盘只读'));
    const { getByTestId, getByText } = render(<TemplateSettingsScreen navigation={navigation} />);
    await waitFor(() => expect(getByTestId('input.templateSettings.content')).toBeTruthy());
    fireEvent.press(getByTestId('action.templateSettings.save'));
    await waitFor(() => expect(getByText('保存失败：磁盘只读')).toBeTruthy());
    expect(getByTestId('state.templateSettings.error')).toBeTruthy();
  });
});

describe('DataPortabilityScreen', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockExport.mockResolvedValue({
      notesCount: 3,
      path: '/docs/exports/archive.json',
      skippedAttachments: 0,
    });
    Alert.alert = jest.fn();
  });

  test('导出 JSON 归档并传递附件开关', async () => {
    const { getByTestId, getByText } = render(<DataPortabilityScreen navigation={navigation} />);
    fireEvent.press(getByTestId('action.dataPortability.exportJson'));
    await waitFor(() =>
      expect(mockExport).toHaveBeenCalledWith({ format: 'json', includeAttachments: false }),
    );
    expect(getByText(/已导出 3 条笔记到/)).toBeTruthy();
    expect(Alert.alert).toHaveBeenCalledWith(
      '导出完成',
      expect.stringContaining('/docs/exports/archive.json'),
      expect.any(Array),
    );
  });

  test('开启附件开关后导出 ZIP', async () => {
    const { getByTestId } = render(<DataPortabilityScreen navigation={navigation} />);
    fireEvent(getByTestId('switch.dataPortability.includeAttachments'), 'valueChange', true);
    fireEvent.press(getByTestId('action.dataPortability.exportZip'));
    await waitFor(() =>
      expect(mockExport).toHaveBeenCalledWith({ format: 'zip', includeAttachments: true }),
    );
  });
});
