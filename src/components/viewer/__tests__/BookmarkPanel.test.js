/**
 * NA-MDVIEW-05：书签必须保存/回传正文位置
 *
 * 面板通过 getPosition 取当前光标偏移写入 position，
 * 跳转时把整条 position 交给 onJump（MarkdownViewer 用它定位光标）。
 */
import React from 'react';
import { render, fireEvent, waitFor } from '@testing-library/react-native';

const mockGetBookmarks = jest.fn();
const mockAddBookmark = jest.fn();
const mockUpdateBookmark = jest.fn();
const mockRemoveBookmark = jest.fn();
const mockHydrateBookmarksFromNote = jest.fn();
const mockSyncBookmarksToNote = jest.fn();

jest.mock('../../../services/bookmarkService', () => ({
  getBookmarks: (...args) => mockGetBookmarks(...args),
  addBookmark: (...args) => mockAddBookmark(...args),
  updateBookmark: (...args) => mockUpdateBookmark(...args),
  removeBookmark: (...args) => mockRemoveBookmark(...args),
  hydrateBookmarksFromNote: (...args) => mockHydrateBookmarksFromNote(...args),
  syncBookmarksToNote: (...args) => mockSyncBookmarksToNote(...args),
}));

jest.mock('../../../context/ThemeContext', () => ({
  useTheme: () => ({
    theme: {
      colors: {
        text: '#111',
        textSecondary: '#666',
        textTertiary: '#888',
        border: '#ddd',
        background: '#fff',
        card: '#fff',
        primary: '#2f80ed',
        error: '#e53935',
      },
    },
  }),
}));

// 测试渲染器没有布局，FlatList 不会渲染任何 cell；换成直接 map。
const mockRN = require('react-native');
mockRN.FlatList = ({ data = [], renderItem, keyExtractor, ...rest }) =>
  React.createElement(
    mockRN.View,
    rest,
    (data || []).map((item, index) =>
      React.createElement(
        React.Fragment,
        { key: keyExtractor ? String(keyExtractor(item, index)) : `row-${index}` },
        renderItem({ item, index, separators: {} }),
      ),
    ),
  );

const BookmarkPanel = require('../BookmarkPanel').default;

const renderPanel = (props = {}) =>
  render(
    <BookmarkPanel
      visible
      onClose={jest.fn()}
      docId="note-1"
      {...props}
    />,
  );

describe('BookmarkPanel 书签位置（NA-MDVIEW-05）', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockGetBookmarks.mockResolvedValue([]);
  });

  it('添加书签时把 getPosition 返回值写入 position', async () => {
    mockAddBookmark.mockImplementation(async (docId, data) => ({
      id: 'bm-1',
      name: data.name,
      page: 1,
      pageNumber: 1,
      offsetY: data.position?.offsetY ?? 0,
      position: data.position,
    }));

    const getPosition = jest.fn(() => ({ charOffset: 42, offsetY: 0 }));
    const { getByPlaceholderText, getByText } = renderPanel({ getPosition });

    fireEvent.changeText(getByPlaceholderText('书签名称'), '重点段落');
    fireEvent.press(getByText('添加'));

    await waitFor(() => expect(mockAddBookmark).toHaveBeenCalled());
    expect(mockAddBookmark).toHaveBeenCalledWith('note-1', {
      name: '重点段落',
      position: { charOffset: 42, offsetY: 0 },
    });
  });

  it('跳转时把 position 一并交给 onJump', async () => {
    const position = { charOffset: 12, offsetY: 180 };
    mockGetBookmarks.mockResolvedValue([
      { id: 'bm-1', name: '旧位置', title: '旧位置', page: 1, offsetY: 180, position },
    ]);

    const onJump = jest.fn();
    const onClose = jest.fn();
    const { getByText } = renderPanel({ onJump, onClose });

    await waitFor(() => expect(getByText('旧位置')).toBeTruthy());
    fireEvent.press(getByText('跳转'));

    expect(onJump).toHaveBeenCalledWith({
      id: 'bm-1',
      page: 1,
      offsetY: 180,
      position,
      name: '旧位置',
    });
  });

  it('没有 getPosition 时退回只存名称，不写入 position', async () => {
    mockAddBookmark.mockImplementation(async (docId, data) => ({
      id: 'bm-2',
      name: data.name,
      page: 1,
      pageNumber: 1,
      offsetY: 0,
      position: data.position,
    }));

    const { getByPlaceholderText, getByText } = renderPanel();

    fireEvent.changeText(getByPlaceholderText('书签名称'), '无位置');
    fireEvent.press(getByText('添加'));

    await waitFor(() => expect(mockAddBookmark).toHaveBeenCalled());
    expect(mockAddBookmark).toHaveBeenCalledWith('note-1', { name: '无位置' });
  });
});

describe('BookmarkPanel 笔记书签同步（NA-DATA-09）', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockGetBookmarks.mockResolvedValue([]);
    mockHydrateBookmarksFromNote.mockResolvedValue(0);
    mockSyncBookmarksToNote.mockResolvedValue(true);
  });

  it('打开面板时按 docId/noteId 合并笔记里的书签', async () => {
    renderPanel({ noteId: 'note-1' });

    await waitFor(() =>
      expect(mockHydrateBookmarksFromNote).toHaveBeenCalledWith('note-1', 'note-1'),
    );
    expect(mockGetBookmarks).toHaveBeenCalledWith('note-1');
  });

  it('没有 noteId 时不读也不写笔记', async () => {
    renderPanel();

    await waitFor(() => expect(mockGetBookmarks).toHaveBeenCalled());
    expect(mockHydrateBookmarksFromNote).not.toHaveBeenCalled();
    expect(mockSyncBookmarksToNote).not.toHaveBeenCalled();
  });

  it('新增书签后把整份列表写回笔记', async () => {
    mockAddBookmark.mockResolvedValue({ id: 'bm-1', name: '重点', page: 1, offsetY: 0 });
    const { getByPlaceholderText, getByText } = renderPanel({ noteId: 'note-1' });

    fireEvent.changeText(getByPlaceholderText('书签名称'), '重点');
    fireEvent.press(getByText('添加'));

    await waitFor(() =>
      expect(mockSyncBookmarksToNote).toHaveBeenCalledWith('note-1', 'note-1'),
    );
  });

  it('删除书签确认后写回笔记，且刷新不再从笔记导入', async () => {
    const alertSpy = jest.spyOn(require('react-native').Alert, 'alert');
    alertSpy.mockImplementation((title, message, buttons) => {
      const confirm = (buttons || []).find(button => button.style === 'destructive');
      if (confirm && confirm.onPress) {
        confirm.onPress();
      }
    });
    mockGetBookmarks.mockResolvedValue([
      { id: 'bm-1', name: '重点', title: '重点', page: 1, offsetY: 0 },
    ]);
    const { getByText } = renderPanel({ noteId: 'note-1' });

    await waitFor(() => expect(getByText('重点')).toBeTruthy());
    fireEvent.press(getByText('删除'));

    await waitFor(() =>
      expect(mockSyncBookmarksToNote).toHaveBeenCalledWith('note-1', 'note-1'),
    );
    expect(mockRemoveBookmark).toHaveBeenCalledWith('note-1', 'bm-1');
    // 打开时 hydrate 一次；删除后的 reload({hydrate:false}) 不再 hydrate。
    expect(mockHydrateBookmarksFromNote).toHaveBeenCalledTimes(1);
    alertSpy.mockRestore();
  });
});
