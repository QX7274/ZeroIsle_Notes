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
  return ({ children, headerRight }) =>
    ReactLib.createElement(View, null, headerRight, children);
});

const realmService = require('../../../services/database/realmService').default;
const notesApi = require('../../../services/api/notesApi').default;
const MarkdownViewer = require('../MarkdownViewer').default;

const note = {
  _id: 'note-1',
  title: 'md',
  content: 'hello hello',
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

const renderViewer = () =>
  render(
    <MarkdownViewer
      route={{ params: { noteId: 'note-1', uri: 'file:///tmp/a.md', title: 'md' } }}
      navigation={navigation}
    />,
  );

const flush = async () => {
  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
  });
};

describe('MarkdownViewer 查找替换（NA-MDVIEW-07）', () => {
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

  it('查找命中后定位并替换当前一处，自动保存新正文', async () => {
    const { getByTestId } = renderViewer();
    await flush();

    fireEvent.press(getByTestId('action.markdown.toggleFind'));
    fireEvent.changeText(getByTestId('input.markdown.find'), 'hello');
    expect(getByTestId('state.markdown.findStatus').props.children).toBe('1/2');

    fireEvent.press(getByTestId('action.markdown.findNext'));
    expect(getByTestId('input.markdown.content').props.selection).toEqual({
      start: 6,
      end: 11,
    });

    fireEvent.changeText(getByTestId('input.markdown.replace'), 'hi');
    fireEvent.press(getByTestId('action.markdown.replaceOne'));
    await flush();

    expect(getByTestId('input.markdown.content').props.value).toBe('hello hi');

    await act(async () => {
      jest.advanceTimersByTime(2100);
      await Promise.resolve();
    });
    expect(notesApi.autoSaveNote).toHaveBeenCalledWith('note-1', {
      content: 'hello hi',
    });
  });

  it('全部替换覆盖所有匹配且不把替换文本当捕获组', async () => {
    const { getByTestId } = renderViewer();
    await flush();

    fireEvent.press(getByTestId('action.markdown.toggleFind'));
    fireEvent.changeText(getByTestId('input.markdown.find'), 'hello');
    fireEvent.changeText(getByTestId('input.markdown.replace'), '$&hi');
    fireEvent.press(getByTestId('action.markdown.replaceAll'));
    await flush();

    expect(getByTestId('input.markdown.content').props.value).toBe('$&hi $&hi');
    expect(getByTestId('state.markdown.findStatus').props.children).toBe(
      '已替换 2 处',
    );

    await act(async () => {
      jest.advanceTimersByTime(2100);
      await Promise.resolve();
    });
    expect(notesApi.autoSaveNote).toHaveBeenCalledWith('note-1', {
      content: '$&hi $&hi',
    });
  });
});
