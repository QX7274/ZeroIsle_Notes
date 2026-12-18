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

jest.mock('../../../components/viewer/ViewerLayout', () => {
  const ReactLib = require('react');
  const { View } = require('react-native');
  return ({ children }) => ReactLib.createElement(View, null, children);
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

describe('MarkdownViewer 保存路径（NA-MDVIEW-01/02/09）', () => {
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
  });

  it('正文以 Note.content 为准，防抖保存走 notesApi 并进入同步队列', async () => {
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

    fireEvent.changeText(input, 'edited content');
    await act(async () => {
      jest.advanceTimersByTime(2100);
      await Promise.resolve();
    });

    expect(notesApi.autoSaveNote).toHaveBeenCalledWith('note-1', {
      content: 'edited content',
    });
    expect(notesApi.markNotePendingSync).toHaveBeenCalledWith('note-1', {
      queueKey: 'markdown_autosave',
    });
    // 有 Note 时不再写 StorageItem 副本，避免两份正文分叉。
    expect(realm.create).not.toHaveBeenCalledWith('StorageItem', expect.anything());
  });
});
