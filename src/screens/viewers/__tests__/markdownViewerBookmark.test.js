/**
 * NA-MDVIEW-05：Markdown 书签跳转必须有真实效果
 *
 * 旧实现把书签滚到 scrollRef.offsetY，但 scrollRef 从未绑定任何滚动组件，
 * 跳转是空操作。现在记录正文光标偏移（selection），跳转时设置受控 selection
 * 并聚焦，让 TextInput 把光标滚入可视区。
 */
import React from 'react';
import { Alert } from 'react-native';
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

jest.mock('../../../components/viewer/ViewerLayout', () => {
  const ReactLib = require('react');
  const { View } = require('react-native');
  return ({ children }) => ReactLib.createElement(View, null, children);
});

jest.mock('../../../components/viewer/BookmarkPanel', () => {
  const ReactLib = require('react');
  const { View, Text, TouchableOpacity } = require('react-native');
  return function MockBookmarkPanel({ onJump, getPosition, docId, noteId }) {
    const [snapshot, setSnapshot] = ReactLib.useState(null);
    return ReactLib.createElement(
      View,
      { testID: 'mock.bookmarkPanel' },
      ReactLib.createElement(Text, { testID: 'mock.bookmark.noteId' }, String(noteId)),
      ReactLib.createElement(Text, { testID: 'mock.bookmark.docId' }, String(docId)),
      ReactLib.createElement(
        Text,
        { testID: 'mock.bookmark.position' },
        JSON.stringify(snapshot),
      ),
      ReactLib.createElement(TouchableOpacity, {
        testID: 'mock.bookmark.readPosition',
        onPress: () => setSnapshot(getPosition ? getPosition() : null),
      }),
      ReactLib.createElement(TouchableOpacity, {
        testID: 'mock.bookmark.jump',
        onPress: () =>
          onJump({
            id: 'bm-1',
            name: '书签',
            position: { charOffset: 6, offsetY: 30 },
          }),
      }),
      ReactLib.createElement(TouchableOpacity, {
        testID: 'mock.bookmark.jumpLegacy',
        onPress: () => onJump({ id: 'bm-old', name: '旧书签' }),
      }),
    );
  };
});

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
  objectForPrimaryKey: jest.fn((schema, id) => (schema === 'Note' && id === 'note-1' ? note : null)),
  objects: jest.fn(() => ({ filtered: () => [] })),
  write: callback => callback(),
  create: jest.fn(),
};

const navigation = {
  addListener: jest.fn(() => jest.fn()),
  navigate: jest.fn(),
  goBack: jest.fn(),
};

const renderViewer = async () => {
  const utils = render(
    <MarkdownViewer
      route={{ params: { noteId: 'note-1', uri: 'file:///tmp/a.md', title: 'md' } }}
      navigation={navigation}
    />,
  );
  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
  });
  return utils;
};

describe('MarkdownViewer 书签位置与跳转（NA-MDVIEW-05）', () => {
  beforeEach(() => {
    jest.useFakeTimers();
    jest.clearAllMocks();
    realmService.getRealm.mockResolvedValue(realm);
    notesApi.autoSaveNote.mockResolvedValue({});
    notesApi.markNotePendingSync.mockResolvedValue({});
    notesApi.updateNote.mockResolvedValue({ success: true });
  });

  afterEach(() => {
    jest.useRealTimers();
    jest.restoreAllMocks();
  });

  it('记录正文光标偏移与滚动位置，添加书签时返回真实位置', async () => {
    const { getByTestId } = await renderViewer();
    // NA-DATA-09：查看器把 noteId 交给书签面板，用于读写笔记里的 pdfBookmarks。
    expect(getByTestId('mock.bookmark.noteId').props.children).toBe('note-1');
    expect(getByTestId('mock.bookmark.docId').props.children).toBe('note-1');
    const input = getByTestId('input.markdown.content');

    fireEvent(input, 'selectionChange', {
      nativeEvent: { selection: { start: 6, end: 6 } },
    });
    fireEvent(input, 'scroll', {
      nativeEvent: { contentOffset: { y: 30 } },
    });
    fireEvent.press(getByTestId('mock.bookmark.readPosition'));

    const position = JSON.parse(getByTestId('mock.bookmark.position').props.children);
    expect(position).toEqual({ charOffset: 6, offsetY: 30 });
  });

  it('跳转设置受控 selection，用户再次移动光标后交还控制权', async () => {
    const { getByTestId } = await renderViewer();
    const input = getByTestId('input.markdown.content');

    fireEvent.press(getByTestId('mock.bookmark.jump'));
    expect(getByTestId('input.markdown.content').props.selection).toEqual({
      start: 6,
      end: 6,
    });

    await act(async () => {
      jest.advanceTimersByTime(300);
    });

    fireEvent(input, 'selectionChange', {
      nativeEvent: { selection: { start: 2, end: 2 } },
    });
    expect(getByTestId('input.markdown.content').props.selection).toBeUndefined();
  });

  it('旧书签没有位置时提示，不再静默假装跳转', async () => {
    const alertSpy = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
    const { getByTestId } = await renderViewer();

    fireEvent.press(getByTestId('mock.bookmark.jumpLegacy'));

    expect(alertSpy).toHaveBeenCalledWith(
      '无法定位书签',
      '该书签没有保存正文位置（可能来自旧版本），请删除后重新添加。',
    );
    expect(getByTestId('input.markdown.content').props.selection).toBeUndefined();
  });
});
