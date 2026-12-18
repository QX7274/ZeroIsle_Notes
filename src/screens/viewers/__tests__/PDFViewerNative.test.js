/**
 * PDFViewerNative 行为冒烟测试
 *
 * 覆盖三条主链路：
 * 1. 普通 PDF：标题、加载覆盖层、保存按钮、无附件入口；
 * 2. 带 noteId 的 PDF：附件入口可打开附件面板；
 * 3. Word/PPT 文件：无转换结果时给出可操作的「开始转换」错误态。
 *
 * 原生组件与重型依赖全部以最小桩替换，断言的是 JS 侧编排而不是原生渲染。
 */

import React from 'react';
import {act, fireEvent, render, waitFor} from '@testing-library/react-native';

// NA-FILE-04：书签面板在本文件只验证「查看器如何接线」（开关、docId、当前页、
// 跳页派发），面板自身的增删改由 BookmarkPanel 的测试覆盖。这里记录每次渲染
// 收到的 props，避免通过渲染出的文案反推回调。
const mockBookmarkPanelProps = {current: null};
jest.mock('../../../components/viewer/BookmarkPanel', () => {
  const ReactMock = require('react');
  const {View} = require('react-native');
  return function MockBookmarkPanel(props) {
    mockBookmarkPanelProps.current = props;
    return props.visible
      ? ReactMock.createElement(View, {
          testID: 'stub.bookmarkPanel',
          accessibilityLabel: `书签面板 ${props.docId}`,
        })
      : null;
  };
});

// NA-FILE-04：目录/缩略图面板同样只验证查看器接线（uri、页码、跳页、关闭）。
const mockPdfNavigationProps = {current: null};
jest.mock('../../../components/viewer/PdfNavigationPanel', () => {
  const ReactMock = require('react');
  const {View} = require('react-native');
  return function MockPdfNavigationPanel(props) {
    mockPdfNavigationProps.current = props;
    return props.visible
      ? ReactMock.createElement(View, {
          testID: 'stub.pdfNavigation',
          accessibilityLabel: `PDF导航 ${props.uri}`,
        })
      : null;
  };
});

const mockShareFile = jest.fn(() => Promise.resolve({action: 'sharedAction'}));
jest.mock('../../../utils/shareFile', () => ({
  __esModule: true,
  shareFile: (...args) => mockShareFile(...args),
}));

// NA-FILE-11：打印/另存为只验证 JS 接线与失败提示；系统面板属设备证据。
const mockPrintPdfFile = jest.fn(() => Promise.resolve({completed: true}));
const mockSavePdfFileAs = jest.fn(() =>
  Promise.resolve({uri: 'content://saved/note.pdf'}),
);
jest.mock('../../../services/pdf/pdfFileActionsService', () => ({
  __esModule: true,
  printPdf: (...args) => mockPrintPdfFile(...args),
  savePdfAs: (...args) => mockSavePdfFileAs(...args),
}));

const mockAddFile = jest.fn();
const mockAddSnippet = jest.fn();

jest.mock('../../../context/ThemeContext', () => ({
  useTheme: () => ({
    colors: {
      background: '#101418',
      card: '#1C2228',
      text: '#F5F7FA',
      textSecondary: '#AAB4BE',
      primary: '#4C9AFF',
      onPrimary: '#FFFFFF',
      secondary: '#6B7785',
      border: '#2C3540',
      error: '#FF6B6B',
    },
    theme: {colors: {}},
  }),
}));

jest.mock('../../../components/viewer/ViewerLayout', () => {
  const ReactMock = require('react');
  const {View, Text} = require('react-native');
  return function MockViewerLayout({title, headerLeft, headerRight, children}) {
    return ReactMock.createElement(
      View,
      {testID: 'stub.viewerLayout'},
      ReactMock.createElement(Text, {testID: 'stub.viewerLayout.title'}, title),
      ReactMock.createElement(View, {testID: 'stub.viewerLayout.headerLeft'}, headerLeft),
      ReactMock.createElement(View, {testID: 'stub.viewerLayout.headerRight'}, headerRight),
      children,
    );
  };
});

jest.mock('../../../components/viewer/BackButton', () => {
  const ReactMock = require('react');
  const {Text} = require('react-native');
  return function MockBackButton() {
    return ReactMock.createElement(Text, {testID: 'stub.backButton'}, '返回');
  };
});

jest.mock('../../../components/common/SaveButton', () => {
  const ReactMock = require('react');
  const {Text} = require('react-native');
  return function MockSaveButton() {
    return ReactMock.createElement(Text, {testID: 'stub.saveButton'}, '保存');
  };
});

jest.mock('../../../components/common/LoadingIndicator', () => {
  const ReactMock = require('react');
  const {Text} = require('react-native');
  return function MockLoadingIndicator({message}) {
    return ReactMock.createElement(Text, {testID: 'stub.loadingIndicator'}, message);
  };
});

jest.mock('../../note/components/AttachmentPanel', () => {
  const ReactMock = require('react');
  const {View} = require('react-native');
  return function MockAttachmentPanel({visible, noteId}) {
    return visible
      ? ReactMock.createElement(View, {
          testID: 'stub.attachmentPanel',
          accessibilityLabel: `附件面板 ${noteId}`,
        })
      : null;
  };
});

jest.mock('../../../hooks/useNativeToolbarBridge', () => ({
  __esModule: true,
  SELECTED_STROKE_MOVE_STEP: 2,
  useNativeToolbarBridge: jest.fn(() => ({
    currentTool: 'pen',
    currentColor: '#000000',
    currentStrokeWidth: 2,
    requestRecognition: jest.fn(),
    scheduleRecognition: jest.fn(),
    onDeleteSelectedStrokes: jest.fn(),
    onDuplicateSelectedStrokes: jest.fn(),
    onMoveSelectedStrokes: jest.fn(),
    onClearStrokeSelection: jest.fn(),
  })),
}));

jest.mock('../../../hooks/useAutoSaveOnExit', () => ({
  useAutoSaveOnExit: jest.fn(),
}));

jest.mock('../../../services/database/realmService', () => ({
  __esModule: true,
  default: {
    realmOpenFailed: false,
    realmOpenFailureReason: '',
    canUseRealmForWrites: jest.fn(() => true),
    getRealm: jest.fn(async () => ({
      objectForPrimaryKey: jest.fn(() => null),
      schema: {
        find: jest.fn(() => ({properties: {pdfAnnotations: {}}})),
      },
      write: jest.fn(callback => callback()),
      create: jest.fn(() => ({})),
    })),
    forceFlush: jest.fn(async () => {}),
  },
}));

jest.mock('../../../native/permanentStorageBridge', () => ({
  __esModule: true,
  default: {},
}));

jest.mock('../../../services/api/notesApi', () => ({
  __esModule: true,
  default: {},
}));

jest.mock('../../../services/search/noteIndexService', () => ({
  upsertNoteIndexSafe: jest.fn(),
}));

jest.mock('../../../services/notes/ocrNoteService', () => ({
  createNoteFromRecognition: jest.fn(),
}));

jest.mock('../../../services/kbSnippetStore', () => ({
  __esModule: true,
  addSnippet: (...args) => mockAddSnippet(...args),
}));

jest.mock('../../../services/document/pdfTextExtractionService', () => ({
  __esModule: true,
  default: {
    extractText: jest.fn(async () => []),
    buildPdfIndexText: jest.fn(() => ''),
  },
}));

jest.mock('../../../services/fileHistoryService', () => ({
  __esModule: true,
  default: {addFile: (...args) => mockAddFile(...args)},
}));

jest.mock('../../../services/offline/getNotes', () => ({
  markNoteOpenedAt: jest.fn(),
}));

jest.mock('../../../models/utils/notePreview', () => ({
  withPreviewMetadata: note => note,
}));

jest.mock('../../../utils/dateUtils', () => ({
  toRealmDate: value => value,
}));

// PDFViewerNative 模块加载时就会调用 requireNativeComponent('NativePDFView')；
// 默认 RN mock 把它降级成字符串宿主组件，ref 永远为 null，书签跳页会提前返回。
// 与 reachableNoteEditorAnchors.test.js 同一做法：先用类组件承载 ref，再加载被测模块。
const RN = require('react-native');
RN.findNodeHandle = jest.fn(() => 42);
RN.UIManager = {dispatchViewManagerCommand: jest.fn()};
RN.requireNativeComponent = name => {
  const ReactMock = require('react');
  class NativeComponent extends ReactMock.Component {
    render() {
      return ReactMock.createElement(name, this.props);
    }
  }
  NativeComponent.displayName = `Native(${name})`;
  return NativeComponent;
};

const PDFViewerNative = require('../PDFViewerNative').default;

const makeRoute = params => ({params});

const makeNavigation = () => ({
  navigate: jest.fn(),
  goBack: jest.fn(),
  addListener: jest.fn(() => jest.fn()),
});

describe('PDFViewerNative', () => {
  beforeEach(() => {
    mockAddFile.mockClear();
    mockAddSnippet.mockClear();
    mockBookmarkPanelProps.current = null;
    mockPdfNavigationProps.current = null;
    RN.UIManager.dispatchViewManagerCommand.mockClear();
  });

  it('普通 PDF 展示标题、加载覆盖层与保存按钮，未关联笔记时没有附件入口', () => {
    const {getByTestId, queryByTestId, queryByLabelText, getByText} = render(
      <PDFViewerNative
        route={makeRoute({
          uri: 'file:///tmp/example.pdf',
          title: '示例 PDF',
          fileType: 'pdf',
        })}
        navigation={makeNavigation()}
      />,
    );

    expect(getByTestId('stub.viewerLayout.title').props.children).toBe('示例 PDF');
    expect(getByText('加载 PDF 文档...')).toBeTruthy();
    expect(getByTestId('stub.saveButton')).toBeTruthy();
    expect(queryByTestId('action.pdfViewer.tool.attachments')).toBeNull();
    expect(queryByLabelText('查看附件')).toBeNull();
    expect(queryByTestId('stub.attachmentPanel')).toBeNull();

    expect(mockAddFile).toHaveBeenCalledWith(
      expect.objectContaining({
        uri: 'file:///tmp/example.pdf',
        title: '示例 PDF',
        type: 'pdf',
      }),
    );
  });

  it('关联笔记时附件入口可见，点击后打开附件面板', async () => {
    const {getByTestId, queryByTestId} = render(
      <PDFViewerNative
        route={makeRoute({
          uri: 'file:///tmp/note.pdf',
          title: '笔记附件',
          fileType: 'pdf',
          noteId: 'note-1',
        })}
        navigation={makeNavigation()}
      />,
    );

    await waitFor(() => expect(getByTestId('action.pdfViewer.tool.attachments')).toBeTruthy());
    expect(queryByTestId('stub.attachmentPanel')).toBeNull();

    fireEvent.press(getByTestId('action.pdfViewer.tool.attachments'));

    const panel = getByTestId('stub.attachmentPanel');
    expect(panel.props.accessibilityLabel).toBe('附件面板 note-1');
  });

  it('导出成功后展示分享/关闭入口，分享调用系统 Share', async () => {
    mockShareFile.mockClear();

    const {getByTestId, queryByTestId} = render(
      <PDFViewerNative
        route={makeRoute({
          uri: 'file:///tmp/note.pdf',
          title: '笔记附件',
          fileType: 'pdf',
          noteId: 'note-1',
        })}
        navigation={makeNavigation()}
      />,
    );

    await waitFor(() => expect(getByTestId('native.pdfView')).toBeTruthy());
    expect(queryByTestId('state.pdfViewer.exportBanner')).toBeNull();

    fireEvent(getByTestId('native.pdfView'), 'exportComplete', {
      nativeEvent: {
        success: true,
        outputPath: '/tmp/note_annotated.pdf',
        annotationsData: '[]',
      },
    });

    await waitFor(() =>
      expect(getByTestId('state.pdfViewer.exportBanner')).toBeTruthy(),
    );

    fireEvent.press(getByTestId('action.pdfViewer.shareExport'));
    await waitFor(() =>
      expect(mockShareFile).toHaveBeenCalledWith(
        expect.objectContaining({
          title: '笔记附件',
          url: 'file:///tmp/note_annotated.pdf',
        }),
      ),
    );

    fireEvent.press(getByTestId('action.pdfViewer.dismissExport'));
    expect(queryByTestId('state.pdfViewer.exportBanner')).toBeNull();

  });

  it('搜索 PDF 文本并在结果中跳页', async () => {
    const pdfText = require('../../../services/document/pdfTextExtractionService').default;
    pdfText.extractText.mockResolvedValueOnce([
      {page: 1, text: 'alpha hello beta'},
      {page: 3, text: 'HELLO world hello'},
    ]);

    const {getByTestId, queryByTestId} = render(
      <PDFViewerNative
        route={makeRoute({
          uri: 'file:///tmp/search.pdf',
          title: '可搜索 PDF',
          fileType: 'pdf',
        })}
        navigation={makeNavigation()}
      />,
    );

    await waitFor(() =>
      expect(getByTestId('action.pdfViewer.tool.search')).toBeTruthy(),
    );
    fireEvent.press(getByTestId('action.pdfViewer.tool.search'));
    fireEvent.changeText(getByTestId('input.pdfViewer.search'), 'hello');
    fireEvent.press(getByTestId('action.pdfViewer.searchSubmit'));

    await waitFor(() =>
      expect(getByTestId('state.pdfViewer.searchStatus').props.children).toBe(
        '3 处匹配',
      ),
    );
    expect(getByTestId('action.pdfViewer.searchResult.2')).toBeTruthy();

    fireEvent.press(getByTestId('action.pdfViewer.searchResult.2'));
    expect(queryByTestId('state.pdfViewer.searchPanel')).toBeNull();
  });

  it('头部分享入口把当前 PDF 交给系统分享', async () => {
    mockShareFile.mockClear();
    const {getByTestId} = render(
      <PDFViewerNative
        route={makeRoute({
          uri: 'file:///tmp/share.pdf',
          title: '待分享 PDF',
          fileType: 'pdf',
        })}
        navigation={makeNavigation()}
      />,
    );

    await waitFor(() =>
      expect(getByTestId('action.pdfViewer.tool.share')).toBeTruthy(),
    );
    fireEvent.press(getByTestId('action.pdfViewer.tool.share'));

    await waitFor(() =>
      expect(mockShareFile).toHaveBeenCalledWith(
        expect.objectContaining({
          title: '待分享 PDF',
          url: 'file:///tmp/share.pdf',
        }),
      ),
    );
  });

  it('头部打印/另存为分别调用系统原生通道（NA-FILE-11）', async () => {
    mockPrintPdfFile.mockClear();
    mockSavePdfFileAs.mockClear();
    const {getByTestId} = render(
      <PDFViewerNative
        route={makeRoute({
          uri: 'file:///tmp/actions.pdf',
          title: '文件操作',
          fileType: 'pdf',
        })}
        navigation={makeNavigation()}
      />,
    );

    await waitFor(() =>
      expect(getByTestId('action.pdfViewer.tool.print')).toBeTruthy(),
    );
    fireEvent.press(getByTestId('action.pdfViewer.tool.print'));
    await waitFor(() =>
      expect(mockPrintPdfFile).toHaveBeenCalledWith(
        'file:///tmp/actions.pdf',
        '文件操作',
      ),
    );

    fireEvent.press(getByTestId('action.pdfViewer.tool.saveAs'));
    await waitFor(() =>
      expect(mockSavePdfFileAs).toHaveBeenCalledWith(
        'file:///tmp/actions.pdf',
        '文件操作',
      ),
    );
  });

  it('Word 文档没有已转换 PDF 时展示转换错误态与「开始转换」动作', async () => {
    const {findByText, queryByText} = render(
      <PDFViewerNative
        route={makeRoute({
          uri: 'file:///tmp/report.doc',
          title: '季度报告',
          fileType: 'doc',
        })}
        navigation={makeNavigation()}
      />,
    );

    expect(await findByText(/需要转换为PDF才能查看/)).toBeTruthy();
    expect(queryByText('开始转换')).toBeTruthy();
    expect(queryByText('加载 PDF 文档...')).toBeNull();
  });

  it('书签按钮切换侧栏，未关联笔记时以文件 uri 作为书签归属（NA-FILE-04）', async () => {
    const {getByTestId, queryByTestId} = render(
      <PDFViewerNative
        route={makeRoute({
          uri: 'file:///tmp/bookmarks.pdf',
          title: '书签 PDF',
          fileType: 'pdf',
        })}
        navigation={makeNavigation()}
      />,
    );

    const button = await waitFor(() =>
      getByTestId('action.pdfViewer.tool.bookmarks'),
    );
    expect(button.props.accessibilityState).toEqual({expanded: false});
    expect(button.props.accessibilityLabel).toBe('打开PDF书签');
    expect(queryByTestId('stub.bookmarkPanel')).toBeNull();

    fireEvent.press(button);

    await waitFor(() => expect(getByTestId('stub.bookmarkPanel')).toBeTruthy());
    expect(getByTestId('stub.bookmarkPanel').props.accessibilityLabel).toBe(
      '书签面板 file:///tmp/bookmarks.pdf',
    );
    expect(mockBookmarkPanelProps.current.docId).toBe(
      'file:///tmp/bookmarks.pdf',
    );
    // NA-DATA-09：没有 noteId 的 PDF 不写回笔记书签。
    expect(mockBookmarkPanelProps.current.noteId).toBeNull();
    expect(mockBookmarkPanelProps.current.visible).toBe(true);
    expect(mockBookmarkPanelProps.current.getPosition()).toEqual({page: 1});
    expect(getByTestId('action.pdfViewer.tool.bookmarks').props.accessibilityState).toEqual({expanded: true});

    fireEvent.press(getByTestId('action.pdfViewer.tool.bookmarks'));
    await waitFor(() => expect(queryByTestId('stub.bookmarkPanel')).toBeNull());
  });

  it('跳转书签按 noteId 归档并向原生派发 goToPage（0 基页码）（NA-FILE-04）', async () => {
    const {getByTestId} = render(
      <PDFViewerNative
        route={makeRoute({
          uri: 'file:///tmp/note.pdf',
          title: '笔记附件',
          fileType: 'pdf',
          noteId: 'note-1',
        })}
        navigation={makeNavigation()}
      />,
    );

    const button = await waitFor(() =>
      getByTestId('action.pdfViewer.tool.bookmarks'),
    );
    fireEvent.press(button);
    await waitFor(() =>
      expect(mockBookmarkPanelProps.current?.visible).toBe(true),
    );
    expect(mockBookmarkPanelProps.current.docId).toBe('note-1');
    // NA-DATA-09：面板用 noteId 读写笔记里的 pdfBookmarks。
    expect(mockBookmarkPanelProps.current.noteId).toBe('note-1');

    act(() => {
      mockBookmarkPanelProps.current.onJump({id: 'b-1', name: '第三章', page: 3});
    });

    expect(RN.findNodeHandle).toHaveBeenCalled();
    expect(RN.UIManager.dispatchViewManagerCommand).toHaveBeenCalledWith(
      42,
      'goToPage',
      [2],
    );

    // 页码下限：第 0 页也按第 1 页处理，绝不向原生派发负索引。
    RN.UIManager.dispatchViewManagerCommand.mockClear();
    act(() => {
      mockBookmarkPanelProps.current.onJump({id: 'b-2', page: 0});
    });
    expect(RN.UIManager.dispatchViewManagerCommand).toHaveBeenCalledWith(
      42,
      'goToPage',
      [0],
    );
  });

  it('目录/缩略图入口打开导航面板，跳页后关闭（NA-FILE-04）', async () => {
    const {getByTestId, queryByTestId} = render(
      <PDFViewerNative
        route={makeRoute({
          uri: 'file:///tmp/navigation.pdf',
          title: '导航 PDF',
          fileType: 'pdf',
        })}
        navigation={makeNavigation()}
      />,
    );

    const button = await waitFor(() =>
      getByTestId('action.pdfViewer.tool.navigation'),
    );
    expect(button.props.accessibilityState).toEqual({expanded: false});
    expect(button.props.accessibilityLabel).toBe('打开PDF目录与缩略图');
    expect(queryByTestId('stub.pdfNavigation')).toBeNull();

    fireEvent.press(button);
    await waitFor(() => expect(getByTestId('stub.pdfNavigation')).toBeTruthy());
    expect(mockPdfNavigationProps.current.uri).toBe(
      'file:///tmp/navigation.pdf',
    );
    expect(mockPdfNavigationProps.current.currentPage).toBe(1);
    expect(mockPdfNavigationProps.current.totalPages).toBe(0);
    expect(button.props.accessibilityState).toEqual({expanded: true});

    act(() => {
      mockPdfNavigationProps.current.onJump(4);
    });
    expect(RN.UIManager.dispatchViewManagerCommand).toHaveBeenCalledWith(
      42,
      'goToPage',
      [3],
    );
    await waitFor(() => expect(queryByTestId('stub.pdfNavigation')).toBeNull());
  });
});
