import React from 'react';
import { render, fireEvent, act } from '@testing-library/react-native';

jest.mock('@react-native-async-storage/async-storage', () =>
  require('@react-native-async-storage/async-storage/jest/async-storage-mock'),
);

jest.mock('../../../services/database/realmService', () => ({
  __esModule: true,
  default: { getRealm: jest.fn() },
}));

jest.mock('../../../services/api/notesApi', () => ({
  __esModule: true,
  default: {
    updateNote: jest.fn(),
    autoSaveNote: jest.fn(),
    markNotePendingSync: jest.fn(),
  },
}));

jest.mock('../../../services/fileHistoryService', () => ({
  __esModule: true,
  default: { addFile: jest.fn() },
}));

jest.mock('../../../services/offline/getNotes', () => ({
  markNoteOpenedAt: jest.fn(),
}));

// 只保留工具栏图片按钮与 children；这样可以真实触发 addImage 的行为，
// 而不是断言源码字符串（NA-STACK-08）。
jest.mock('../../../components/viewer/ViewerLayout', () => {
  const ReactLib = require('react');
  const { View, TouchableOpacity, Text } = require('react-native');
  return ({ children, toolbarProps }) =>
    ReactLib.createElement(
      View,
      null,
      ReactLib.createElement(
        TouchableOpacity,
        {
          testID: 'mock.markdown.imageUpload',
          onPress: () =>
            toolbarProps.onImageUpload({
              uri: 'file:///tmp/picked.png',
              fileName: 'picked.png',
              width: 120,
              height: 80,
            }),
        },
        ReactLib.createElement(Text, null, 'upload'),
      ),
      children,
    );
});

const RNFS = require('react-native-fs');
const realmService = require('../../../services/database/realmService').default;
const notesApi = require('../../../services/api/notesApi').default;
const MarkdownViewer = require('../MarkdownViewer').default;

const note = {
  _id: 'note-1',
  title: 'md',
  content: 'hello world',
  metadata: '{}',
};

const realm = {
  objectForPrimaryKey: jest.fn((schema, id) =>
    schema === 'Note' && id === 'note-1' ? note : null,
  ),
  objects: jest.fn(() => ({ filtered: () => [] })),
  write: callback => callback(),
  create: jest.fn(),
};

const navigation = {
  addListener: jest.fn(() => jest.fn()),
  navigate: jest.fn(),
  goBack: jest.fn(),
  canGoBack: () => true,
};

describe('MarkdownViewer 插入图片（NA-MDVIEW-06）', () => {
  beforeEach(() => {
    jest.useFakeTimers();
    jest.clearAllMocks();
    realmService.getRealm.mockResolvedValue(realm);
    notesApi.autoSaveNote.mockResolvedValue({});
    notesApi.markNotePendingSync.mockResolvedValue({});
    notesApi.updateNote.mockResolvedValue({ success: true });
    RNFS.exists.mockResolvedValue(false);
    RNFS.mkdir.mockResolvedValue(undefined);
    RNFS.copyFile.mockResolvedValue(undefined);
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  it('选图后复制到应用目录并把 Markdown 引用写入正文、触发自动保存', async () => {
    const { getByTestId } = render(
      <MarkdownViewer
        route={{ params: { noteId: 'note-1', uri: 'file:///tmp/a.md', title: 'md' } }}
        navigation={navigation}
      />,
    );

    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });

    const input = getByTestId('input.markdown.content');
    expect(input.props.value).toBe('hello world');

    await act(async () => {
      fireEvent.press(getByTestId('mock.markdown.imageUpload'));
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(RNFS.mkdir).toHaveBeenCalledWith('test/documents/md_images');
    expect(RNFS.copyFile).toHaveBeenCalledWith(
      'file:///tmp/picked.png',
      expect.stringMatching(/^test\/documents\/md_images\/.+\.png$/),
    );

    const value = getByTestId('input.markdown.content').props.value;
    expect(value).toContain('![图片](file://test/documents/md_images/');
    expect(value).toContain('.png)');

    await act(async () => {
      jest.advanceTimersByTime(2100);
      await Promise.resolve();
    });

    expect(notesApi.autoSaveNote).toHaveBeenCalledWith('note-1', {
      content: expect.stringContaining('![图片]'),
    });
    expect(notesApi.markNotePendingSync).toHaveBeenCalledWith('note-1', {
      queueKey: 'markdown_autosave',
    });
  });
});
