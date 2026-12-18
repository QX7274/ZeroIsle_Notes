/**
 * FluidInfiniteCanvasScreenNative 行为冒烟测试
 *
 * 覆盖:
 * 1. 无 noteId：默认标题、加载覆盖层与保存按钮；
 * 2. 打开既有画布：Realm 无记录时结束加载、记录最近访问、不误报错误。
 *
 * 原生画布、ViewerLayout、工具栏与 Realm 服务均以最小桩替换，
 * 只验证 JS 侧初始化编排，不代表原生渲染结果。
 */

import React from 'react';
import { Alert } from 'react-native';
import {fireEvent, render, waitFor} from '@testing-library/react-native';

const mockMarkNoteOpenedAt = jest.fn();
const mockDispatch = jest.fn();
const mockUpdateNote = jest.fn();
const mockShareViewAsImage = jest.fn();
const mockShareViewAsPdf = jest.fn();

jest.mock('../../../context/ThemeContext', () => ({
  useTheme: () => ({
    colors: {
      background: '#101418',
      card: '#1C2228',
      text: '#F5F7FA',
      textSecondary: '#AAB4BE',
      primary: '#4C9AFF',
      onPrimary: '#FFFFFF',
      border: '#2C3540',
      error: '#FF6B6B',
    },
  }),
}));

jest.mock('../../../components/viewer/ViewerLayout', () => {
  const ReactMock = require('react');
  const {View, Text} = require('react-native');
  return function MockViewerLayout({title, headerRight, children}) {
    return ReactMock.createElement(
      View,
      {testID: 'stub.viewerLayout'},
      ReactMock.createElement(Text, {testID: 'stub.viewerLayout.title'}, title),
      headerRight,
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

jest.mock('../../../components/common/ZoomIndicator', () => {
  const ReactMock = require('react');
  const {View} = require('react-native');
  return function MockZoomIndicator() {
    return ReactMock.createElement(View, {testID: 'stub.zoomIndicator'});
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

jest.mock('react-redux', () => ({
  useDispatch: () => mockDispatch,
  useSelector: selector => selector({settings: {autoSave: true}}),
}));

jest.mock('../../../redux/slices/notesSlice', () => ({
  addNote: jest.fn(),
}));

jest.mock('../../../services/database/realmService', () => ({
  __esModule: true,
  default: {
    getRealm: jest.fn(async () => ({
      objectForPrimaryKey: jest.fn(() => null),
    })),
  },
}));

jest.mock('../../../services/api/notesApi', () => ({
  __esModule: true,
  default: {
    updateNote: (...args) => mockUpdateNote(...args),
  },
}));

jest.mock('../../../utils/shareViewAsImage', () => ({
  shareViewAsImage: (...args) => mockShareViewAsImage(...args),
  buildShareImageFileName: (title, fallback) => `${title || fallback}.png`,
}));

jest.mock('../../../utils/shareViewAsPdf', () => ({
  shareViewAsPdf: (...args) => mockShareViewAsPdf(...args),
  buildSharePdfFileName: (title, fallback) => `${title || fallback}.pdf`,
}));

jest.mock('../../../models/utils/notePreview', () => ({
  buildNotePreview: jest.fn(),
  mergePreviewMetadata: jest.fn(),
  withPreviewMetadata: note => note,
}));

jest.mock('../../../services/offline/getNotes', () => ({
  markNoteOpenedAt: (...args) => mockMarkNoteOpenedAt(...args),
}));

jest.mock('../../../utils/dateUtils', () => ({
  toRealmDate: value => (value == null ? new Date() : value),
}));

jest.mock('../../../native/permanentStorageBridge', () => ({
  __esModule: true,
  default: {},
}));

jest.mock('../../../services/search/noteIndexService', () => ({
  upsertNoteIndexSafe: jest.fn(),
}));

jest.mock('../../../native/recognitionBridge', () => ({
  recognizeTextInRegion: jest.fn(async () => ''),
}));

jest.mock('../../../services/fileHistoryService', () => ({
  __esModule: true,
  default: {addFile: jest.fn()},
}));

import FluidInfiniteCanvasScreenNative from '../FluidInfiniteCanvasScreenNative';
import realmService from '../../../services/database/realmService';

const makeNavigation = () => ({
  navigate: jest.fn(),
  goBack: jest.fn(),
  addListener: jest.fn(() => jest.fn()),
});

describe('FluidInfiniteCanvasScreenNative', () => {
  beforeEach(() => {
    mockMarkNoteOpenedAt.mockClear();
    mockDispatch.mockClear();
    mockUpdateNote.mockReset();
    mockUpdateNote.mockResolvedValue({ success: true });
    mockShareViewAsImage.mockReset();
    mockShareViewAsImage.mockResolvedValue({});
    mockShareViewAsPdf.mockReset();
    mockShareViewAsPdf.mockResolvedValue({});
    realmService.getRealm.mockClear();
  });

  it('无 noteId 时展示默认标题、加载覆盖层与保存按钮', () => {
    const {getByTestId, getByText} = render(
      <FluidInfiniteCanvasScreenNative
        route={{params: {}}}
        navigation={makeNavigation()}
      />,
    );

    expect(getByTestId('stub.viewerLayout.title').props.children).toBe(
      '无限画布',
    );
    expect(getByText('加载原生无限画布...')).toBeTruthy();
    expect(getByTestId('stub.saveButton')).toBeTruthy();
  });

  it('打开既有画布时结束加载、记录最近访问且不误报错误', async () => {
    const {getByTestId, queryByText} = render(
      <FluidInfiniteCanvasScreenNative
        route={{params: {noteId: 'note-1', title: '我的画布'}}}
        navigation={makeNavigation()}
      />,
    );

    expect(getByTestId('stub.viewerLayout.title').props.children).toBe('我的画布');

    await waitFor(() =>
      expect(queryByText('加载原生无限画布...')).toBeNull(),
    );
    expect(queryByText('加载画布失败')).toBeNull();
    expect(mockMarkNoteOpenedAt).toHaveBeenCalledWith('note-1');
  });

  it('加载失败时提供重试，重试成功后错误覆盖层消失', async () => {
    realmService.getRealm.mockRejectedValueOnce(new Error('db down'));

    const {getByTestId, getByText, queryByText} = render(
      <FluidInfiniteCanvasScreenNative
        route={{params: {noteId: 'note-retry'}}}
        navigation={makeNavigation()}
      />,
    );

    await waitFor(() => expect(getByText('加载画布失败')).toBeTruthy());

    fireEvent.press(getByTestId('action.infiniteCanvas.error.retry'));

    await waitFor(() => expect(queryByText('加载画布失败')).toBeNull());
    expect(realmService.getRealm).toHaveBeenCalledTimes(2);
  });

  it('重命名画布时写入本地/同步层并回显新标题（NA-CANVAS-05）', async () => {
    const {getByTestId, queryByText} = render(
      <FluidInfiniteCanvasScreenNative
        route={{params: {noteId: 'note-1', title: '我的画布'}}}
        navigation={makeNavigation()}
      />,
    );
    await waitFor(() => expect(queryByText('加载原生无限画布...')).toBeNull());

    fireEvent.press(getByTestId('action.infiniteCanvas.rename'));
    fireEvent.changeText(
      getByTestId('input.infiniteCanvas.titleEditor'),
      '  周会白板  ',
    );
    fireEvent.press(getByTestId('action.infiniteCanvas.titleEditor.save'));

    await waitFor(() =>
      expect(mockUpdateNote).toHaveBeenCalledWith('note-1', {
        title: '周会白板',
      }),
    );
    expect(getByTestId('stub.viewerLayout.title').props.children).toBe(
      '周会白板',
    );
  });

  it('重命名失败时回滚标题并提示（NA-CANVAS-05）', async () => {
    mockUpdateNote.mockRejectedValueOnce(new Error('网络不可用'));
    const alertSpy = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
    const {getByTestId, queryByText} = render(
      <FluidInfiniteCanvasScreenNative
        route={{params: {noteId: 'note-1', title: '我的画布'}}}
        navigation={makeNavigation()}
      />,
    );
    await waitFor(() => expect(queryByText('加载原生无限画布...')).toBeNull());

    fireEvent.press(getByTestId('action.infiniteCanvas.rename'));
    fireEvent.changeText(
      getByTestId('input.infiniteCanvas.titleEditor'),
      '失败的标题',
    );
    fireEvent.press(getByTestId('action.infiniteCanvas.titleEditor.save'));

    await waitFor(() =>
      expect(alertSpy).toHaveBeenCalledWith('重命名失败', '网络不可用'),
    );
    expect(getByTestId('stub.viewerLayout.title').props.children).toBe(
      '我的画布',
    );
    alertSpy.mockRestore();
  });

  it('从头部打开内容模板选择并可取消（NA-CANVAS-09）', () => {
    const {getByTestId} = render(
      <FluidInfiniteCanvasScreenNative
        route={{params: {}}}
        navigation={makeNavigation()}
      />,
    );

    expect(getByTestId('canvasTemplateModal.root').props.visible).toBe(false);
    fireEvent.press(getByTestId('action.infiniteCanvas.template'));
    expect(getByTestId('canvasTemplateModal.root').props.visible).toBe(true);
    expect(getByTestId('action.canvasTemplate.meeting')).toBeTruthy();

    fireEvent.press(getByTestId('action.canvasTemplate.cancel'));
    expect(getByTestId('canvasTemplateModal.root').props.visible).toBe(false);
  });

  it('分享当前画布时把原生视图交给截图分享（NA-CANVAS-05）', async () => {
    const {getByTestId, queryByText} = render(
      <FluidInfiniteCanvasScreenNative
        route={{params: {noteId: 'note-1', title: '我的画布'}}}
        navigation={makeNavigation()}
      />,
    );
    await waitFor(() => expect(queryByText('加载原生无限画布...')).toBeNull());

    fireEvent.press(getByTestId('action.infiniteCanvas.shareImage'));

    await waitFor(() => expect(mockShareViewAsImage).toHaveBeenCalled());
    const options = mockShareViewAsImage.mock.calls[0][1];
    expect(options).toEqual(
      expect.objectContaining({
        fileName: '我的画布.png',
        title: '我的画布',
      }),
    );
  });

  it('导出当前画布 PDF 时把原生视图交给 PDF 导出（NA-CANVAS-05）', async () => {
    const {getByTestId, queryByText} = render(
      <FluidInfiniteCanvasScreenNative
        route={{params: {noteId: 'note-1', title: '我的画布'}}}
        navigation={makeNavigation()}
      />,
    );
    await waitFor(() => expect(queryByText('加载原生无限画布...')).toBeNull());

    fireEvent.press(getByTestId('action.infiniteCanvas.exportPdf'));

    await waitFor(() => expect(mockShareViewAsPdf).toHaveBeenCalled());
    const options = mockShareViewAsPdf.mock.calls[0][1];
    expect(options).toEqual(
      expect.objectContaining({
        fileName: '我的画布.pdf',
        title: '我的画布',
      }),
    );
  });
});
