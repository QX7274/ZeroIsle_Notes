import {
  SHARE_CAPTURE_EVENT,
  consumePendingSharedText,
  isShareCaptureAvailable,
  normalizeSharedText,
  subscribeShareCapture,
} from '../shareCaptureService';

describe('shareCaptureService', () => {
  test('normalizeSharedText 归一化换行、裁剪空白并限制长度', () => {
    expect(normalizeSharedText('  第一行\r\n第二行  ')).toBe('第一行\n第二行');
    expect(normalizeSharedText('   ')).toBeNull();
    expect(normalizeSharedText(null)).toBeNull();
    expect(normalizeSharedText('x'.repeat(20000))).toHaveLength(10000);
  });

  test('consumePendingSharedText 读取后由原生清空', async () => {
    let pending = '分享的文本';
    const nativeModule = {
      getPendingText: jest.fn(async () => {
        const value = pending;
        pending = null;
        return value;
      }),
    };
    expect(isShareCaptureAvailable(nativeModule)).toBe(false); // 缺 addListener，视为不支持事件
    expect(isShareCaptureAvailable({ ...nativeModule, addListener: jest.fn() })).toBe(true);
    await expect(consumePendingSharedText(nativeModule)).resolves.toBe('分享的文本');
    await expect(consumePendingSharedText(nativeModule)).resolves.toBeNull();
  });

  test('consumePendingSharedText 在模块缺失/抛错时返回 null', async () => {
    await expect(consumePendingSharedText(null)).resolves.toBeNull();
    const broken = {
      getPendingText: jest.fn(async () => {
        throw new Error('native error');
      }),
    };
    await expect(consumePendingSharedText(broken)).resolves.toBeNull();
  });

  test('subscribeShareCapture 订阅事件并支持取消', () => {
    const nativeModule = {
      getPendingText: jest.fn(),
      addListener: jest.fn(),
      removeListeners: jest.fn(),
    };
    const remove = jest.fn();
    const listeners = [];
    class FakeEmitter {
      addListener(eventName, callback) {
        listeners.push({ eventName, callback });
        return { remove };
      }
    }
    const received = jest.fn();
    const unsubscribe = subscribeShareCapture(received, {
      nativeModule,
      EventEmitterClass: FakeEmitter,
    });
    expect(listeners[0].eventName).toBe(SHARE_CAPTURE_EVENT);
    listeners[0].callback(' 分享内容\r\n第二行 ');
    expect(received).toHaveBeenCalledWith('分享内容\n第二行');
    listeners[0].callback('   ');
    expect(received).toHaveBeenCalledTimes(1);
    unsubscribe();
    expect(remove).toHaveBeenCalled();
  });

  test('模块不可用时 subscribeShareCapture 返回空操作', () => {
    const unsubscribe = subscribeShareCapture(jest.fn(), { nativeModule: null });
    expect(typeof unsubscribe).toBe('function');
    expect(() => unsubscribe()).not.toThrow();
  });
});
