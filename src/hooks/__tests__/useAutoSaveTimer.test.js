/**
 * NA-STACK-08：自动保存定时器的行为测试（假定时器），替代只读源码字符串。
 */
import { act, renderHook } from '@testing-library/react-native';
import { useAutoSaveTimer } from '../useAutoSaveTimer';

describe('useAutoSaveTimer', () => {
  beforeEach(() => {
    jest.useFakeTimers();
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  test('开启且有未保存内容时，延迟后只触发一次', () => {
    const onAutoSave = jest.fn();
    renderHook(() =>
      useAutoSaveTimer({
        enabled: true,
        hasUnsavedChanges: true,
        noteId: 'note-1',
        onAutoSave,
        delayMs: 3000,
      }),
    );

    act(() => {
      jest.advanceTimersByTime(2999);
    });
    expect(onAutoSave).not.toHaveBeenCalled();

    act(() => {
      jest.advanceTimersByTime(1);
    });
    expect(onAutoSave).toHaveBeenCalledTimes(1);

    act(() => {
      jest.advanceTimersByTime(30000);
    });
    expect(onAutoSave).toHaveBeenCalledTimes(1);
  });

  test('设置关闭时永不排程', () => {
    const onAutoSave = jest.fn();
    renderHook(() =>
      useAutoSaveTimer({
        enabled: false,
        hasUnsavedChanges: true,
        noteId: 'note-1',
        onAutoSave,
      }),
    );

    act(() => {
      jest.advanceTimersByTime(60000);
    });
    expect(onAutoSave).not.toHaveBeenCalled();
  });

  test('没有未保存内容或没有笔记 id 时不排程', () => {
    const onAutoSave = jest.fn();
    const { rerender } = renderHook(
      props => useAutoSaveTimer(props),
      {
        initialProps: {
          enabled: true,
          hasUnsavedChanges: false,
          noteId: 'note-1',
          onAutoSave,
        },
      },
    );

    act(() => {
      jest.advanceTimersByTime(5000);
    });
    expect(onAutoSave).not.toHaveBeenCalled();

    rerender({ enabled: true, hasUnsavedChanges: true, noteId: null, onAutoSave });
    act(() => {
      jest.advanceTimersByTime(5000);
    });
    expect(onAutoSave).not.toHaveBeenCalled();
  });

  test('卸载会清理定时器', () => {
    const onAutoSave = jest.fn();
    const { unmount } = renderHook(() =>
      useAutoSaveTimer({
        enabled: true,
        hasUnsavedChanges: true,
        noteId: 'note-1',
        onAutoSave,
      }),
    );

    act(() => {
      jest.advanceTimersByTime(1000);
    });
    unmount();
    act(() => {
      jest.advanceTimersByTime(10000);
    });
    expect(onAutoSave).not.toHaveBeenCalled();
  });
});
