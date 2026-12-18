/**
 * NA-FILE-04：PDF 目录/缩略图面板交互契约。
 *
 * 原生 PDF 解析用服务桩替换；这里只验证四态、页签切换、跳页与关闭。
 */
const React = require('react');
const {fireEvent, render} = require('@testing-library/react-native');

const mockLoadOutline = jest.fn();
const mockLoadThumbnails = jest.fn();

jest.mock('../../../services/pdf/pdfToolsService', () => {
  const actual = jest.requireActual('../../../services/pdf/pdfToolsService');
  return {
    ...actual,
    loadPdfOutline: (...args) => mockLoadOutline(...args),
    loadPdfThumbnails: (...args) => mockLoadThumbnails(...args),
  };
});

jest.mock('react-native-vector-icons/MaterialIcons', () => {
  const ReactMock = require('react');
  const {Text} = require('react-native');
  return function MockIcon({name}) {
    return ReactMock.createElement(Text, {testID: `icon.${name}`}, name);
  };
});

const PdfNavigationPanel = require('../PdfNavigationPanel').default;

const colors = {
  card: '#FFFFFF',
  text: '#111111',
  textSecondary: '#666666',
  primary: '#2563EB',
  border: '#E5E7EB',
};

const renderPanel = (props = {}) =>
  render(
    <PdfNavigationPanel
      visible
      onClose={jest.fn()}
      uri="file:///tmp/demo.pdf"
      currentPage={1}
      totalPages={10}
      onJump={jest.fn()}
      colors={colors}
      {...props}
    />,
  );

describe('PdfNavigationPanel', () => {
  beforeEach(() => {
    mockLoadOutline.mockReset();
    mockLoadThumbnails.mockReset();
    mockLoadThumbnails.mockResolvedValue([]);
  });

  test('目录按层级展示，点击章节跳页', async () => {
    mockLoadOutline.mockResolvedValue({
      supported: true,
      items: [
        {
          title: '第一章',
          page: 1,
          children: [{title: '1.1 背景', page: 2}],
        },
        {title: '第二章', page: 5},
      ],
      reason: '',
    });
    const onJump = jest.fn();
    const {findByText, getByTestId, getByText} = renderPanel({onJump});

    expect(await findByText('第一章')).toBeTruthy();
    expect(getByText('1.1 背景')).toBeTruthy();
    expect(getByText('第二章')).toBeTruthy();
    expect(getByTestId('action.pdfNavigation.outline.0')).toBeTruthy();

    fireEvent.press(getByTestId('action.pdfNavigation.outline.0-0'));
    expect(onJump).toHaveBeenCalledWith(2);
  });

  test('Android 不支持目录时显示平台限制，不冒充空目录', async () => {
    mockLoadOutline.mockResolvedValue({
      supported: false,
      items: [],
      reason: '当前平台不支持读取 PDF 目录',
    });
    const {findByTestId, getByText} = renderPanel();

    expect(
      await findByTestId('state.pdfNavigation.outline.unsupported'),
    ).toBeTruthy();
    expect(getByText('当前平台不支持读取 PDF 目录')).toBeTruthy();
  });

  test('支持目录但没有条目时显示「没有目录」', async () => {
    mockLoadOutline.mockResolvedValue({
      supported: true,
      items: [],
      reason: '',
    });
    const {findByTestId} = renderPanel();
    expect(
      await findByTestId('state.pdfNavigation.outline.empty'),
    ).toBeTruthy();
  });

  test('目录读取失败可重试', async () => {
    mockLoadOutline
      .mockRejectedValueOnce(new Error('读取失败'))
      .mockResolvedValueOnce({
        supported: true,
        items: [{title: '第一章', page: 3}],
        reason: '',
      });
    const {findByTestId, findByText, getByTestId} = renderPanel();

    expect(
      await findByTestId('state.pdfNavigation.outline.error'),
    ).toBeTruthy();
    fireEvent.press(getByTestId('action.pdfNavigation.retryOutline'));
    expect(await findByText('第一章')).toBeTruthy();
    expect(mockLoadOutline).toHaveBeenCalledTimes(2);
  });

  test('缩略图页签按需加载并可跳页', async () => {
    mockLoadOutline.mockResolvedValue({
      supported: true,
      items: [],
      reason: '',
    });
    mockLoadThumbnails.mockResolvedValue([
      {
        page: 2,
        dataUri: 'data:image/jpeg;base64,QUJD',
        width: 160,
        height: 220,
      },
    ]);
    const onJump = jest.fn();
    const {getByTestId, findByTestId} = renderPanel({onJump, currentPage: 2});

    expect(mockLoadThumbnails).not.toHaveBeenCalled();
    fireEvent.press(getByTestId('tab.pdfNavigation.thumbnails'));

    const thumbnail = await findByTestId(
      'action.pdfNavigation.thumbnail.2',
    );
    expect(mockLoadThumbnails).toHaveBeenCalledWith(
      'file:///tmp/demo.pdf',
      {startPage: 1, count: 12, width: 160},
    );
    expect(thumbnail.props.accessibilityState).toEqual({selected: true});

    fireEvent.press(thumbnail);
    expect(onJump).toHaveBeenCalledWith(2);
  });

  test('缩略图加载失败可重试', async () => {
    mockLoadOutline.mockResolvedValue({
      supported: true,
      items: [],
      reason: '',
    });
    mockLoadThumbnails
      .mockRejectedValueOnce(new Error('渲染失败'))
      .mockResolvedValueOnce([
        {
          page: 1,
          dataUri: 'data:image/jpeg;base64,QUJD',
          width: 160,
          height: 220,
        },
      ]);
    const {getByTestId, findByTestId} = renderPanel();

    fireEvent.press(getByTestId('tab.pdfNavigation.thumbnails'));
    expect(
      await findByTestId('state.pdfNavigation.thumbnails.error'),
    ).toBeTruthy();

    fireEvent.press(getByTestId('action.pdfNavigation.retryThumbnails'));
    expect(
      await findByTestId('action.pdfNavigation.thumbnail.1'),
    ).toBeTruthy();
  });

  test('关闭按钮与遮罩都只关闭面板', async () => {
    mockLoadOutline.mockResolvedValue({
      supported: true,
      items: [],
      reason: '',
    });
    const onClose = jest.fn();
    const onJump = jest.fn();
    const {getByTestId, findByTestId} = renderPanel({onClose, onJump});

    await findByTestId('state.pdfNavigation.outline.empty');
    fireEvent.press(getByTestId('action.pdfNavigation.close'));
    fireEvent.press(getByTestId('modal.pdfNavigation.backdrop'));
    expect(onClose).toHaveBeenCalledTimes(2);
    expect(onJump).not.toHaveBeenCalled();
  });
});
