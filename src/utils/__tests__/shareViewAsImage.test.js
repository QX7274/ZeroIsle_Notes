/**
 * 原生视图截图分享（NA-PAGED-07 / NA-CANVAS-05）行为测试。
 *
 * 重点不是「调用了 captureRef」，而是：
 * - 截图路径转成 file:// URL 交给系统分享；
 * - 截图失败/返回空路径必须抛出，调用方才能显示错误；
 * - 标题生成安全文件名。
 */
jest.mock('react-native-view-shot', () => ({
  captureRef: jest.fn(),
}));
jest.mock('react-native-share', () => ({
  __esModule: true,
  default: { open: jest.fn() },
}));

const { captureRef } = require('react-native-view-shot');
const Share = require('react-native-share').default;

const {
  shareViewAsImage,
  buildShareImageFileName,
} = require('../shareViewAsImage');

describe('shareViewAsImage', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    Share.open.mockResolvedValue({});
  });

  test('把截图临时文件转成 file:// 后交给系统分享', async () => {
    captureRef.mockResolvedValue('/tmp/note-shot.png');
    const viewRef = { current: { id: 1 } };

    const path = await shareViewAsImage(viewRef, {
      fileName: '我的画布.png',
      title: '我的画布',
    });

    expect(captureRef).toHaveBeenCalledWith(viewRef, {
      format: 'png',
      quality: 0.95,
      result: 'tmpfile',
    });
    expect(Share.open).toHaveBeenCalledWith({
      url: 'file:///tmp/note-shot.png',
      type: 'image/png',
      filename: '我的画布.png',
      title: '我的画布',
      failOnCancel: false,
    });
    expect(path).toBe('/tmp/note-shot.png');
  });

  test('已是 file:// 的路径不会重复加前缀', async () => {
    captureRef.mockResolvedValue('file:///tmp/a.png');
    await shareViewAsImage({});
    expect(Share.open.mock.calls[0][0].url).toBe('file:///tmp/a.png');
  });

  test('没有视图时抛出，不调用截图', async () => {
    await expect(shareViewAsImage(null)).rejects.toThrow('视图尚未准备好');
    expect(captureRef).not.toHaveBeenCalled();
    expect(Share.open).not.toHaveBeenCalled();
  });

  test('截图返回空路径时抛出，不打开分享面板', async () => {
    captureRef.mockResolvedValue('');
    await expect(shareViewAsImage({})).rejects.toThrow('截图失败');
    expect(Share.open).not.toHaveBeenCalled();
  });

  test('截图失败时错误向上抛，不伪装成功', async () => {
    captureRef.mockRejectedValue(new Error('capture failed'));
    await expect(shareViewAsImage({})).rejects.toThrow('capture failed');
    expect(Share.open).not.toHaveBeenCalled();
  });

  test('标题中的路径非法字符会被替换为下划线', () => {
    expect(buildShareImageFileName(' 项目/周报:初稿* ')).toBe(
      '项目_周报_初稿_.png',
    );
    expect(buildShareImageFileName('', '分页笔记')).toBe('分页笔记.png');
  });
});
