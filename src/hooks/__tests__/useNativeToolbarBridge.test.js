/**
 * useNativeToolbarBridge 回归测试（本轮手写/工具栏优化）
 *
 * 目标：锁定「工具栏状态 -> 原生命令」这条链路的真实行为，
 * 覆盖此前被忽略的几处：
 *  - 工具配置必须同时下发 setTool/setColor/setStrokeWidth/setInteractionMode/setToolConfig；
 *  - 交互模式必须按工具解析并归一化（lasso -> mixed，pan -> gesture）；
 *  - 撤销/重做状态必须随原生 historyState 与本地操作变化；
 *  - clear 必须把旧范围字符串归一化成原生认识的 canonical 值；
 *  - 套索选择必须真的下发 lassoUpdate/lassoComplete。
 */

const { renderHook, act } = require('@testing-library/react-native');

const RN = require('react-native');

// 每个表面都提供一份 Commands 表，模拟原生 ViewManager 暴露的命令 ID。
const COMMANDS = {
  NativePagedNoteView: {
    setCurrentTool: 8,
    setCurrentColor: 9,
    setCurrentStrokeWidth: 10,
    undo: 4,
    redo: 5,
    clear: 6,
    setPage: 7,
    insertText: 2,
    addImage: 18,
    setToolConfig: 15,
    setInteractionMode: 19,
  },
  NativeInfiniteCanvasView: {
    setCurrentTool: 7,
    setCurrentColor: 8,
    setCurrentStrokeWidth: 9,
    undo: 4,
    redo: 5,
    clear: 6,
    setToolConfig: 10,
    addImage: 15,
    addTextElement: 2,
    lassoUpdate: 20,
    lassoComplete: 21,
  },
};

RN.UIManager = {
  dispatchViewManagerCommand: jest.fn(),
  getViewManagerConfig: jest.fn((name) => ({ Commands: COMMANDS[name] })),
};
RN.findNodeHandle = jest.fn(() => 42);

jest.mock('../../native/recognitionBridge', () => ({
  recognizeHandwriting: jest.fn(async () => '识别文本'),
}));

const { useNativeToolbarBridge, buildHandwritingToolConfig } = require('../useNativeToolbarBridge');

const makeRef = () => ({ current: { __nativeTag: 42 } });

const dispatchNames = () =>
  RN.UIManager.dispatchViewManagerCommand.mock.calls.map((call) => ({
    id: call[1],
    args: call[2],
  }));

const namesById = (idMap) =>
  dispatchNames().map(({ id, args }) => {
    const entry = Object.entries(idMap).find(([, commandId]) => String(commandId) === String(id));
    return { name: entry ? entry[0] : id, args };
  });

beforeEach(() => {
  jest.clearAllMocks();
});

describe('buildHandwritingToolConfig', () => {
  it('补齐默认值并按笔型推导手感参数', () => {
    const config = buildHandwritingToolConfig({ tool: 'pen' });
    expect(config.tool).toBe('pen');
    expect(config.penProfile).toBe('fountain');
    expect(config.size).toBeGreaterThan(0);
    expect(config.opacity).toBeLessThanOrEqual(1);
  });

  it('显式笔型覆盖工具默认笔型', () => {
    const config = buildHandwritingToolConfig({ tool: 'pen', penProfile: 'pencil' });
    expect(config.penProfile).toBe('pencil');
  });

  it('把 size 归一化到合法区间并保留上一次的颜色', () => {
    const first = buildHandwritingToolConfig({ color: '#ff0000', size: 4 });
    const second = buildHandwritingToolConfig({ tool: 'pencil' }, first);
    expect(second.color).toBe('#ff0000');
    expect(second.size).toBe(4);
  });
});

describe('useNativeToolbarBridge 命令分发', () => {
  it('应用工具配置时同时下发工具/颜色/粗细/交互模式/配置快照', () => {
    const ref = makeRef();
    const { result } = renderHook(() => useNativeToolbarBridge(ref, 'paged'));

    act(() => {
      result.current.setToolConfig({ tool: 'pen', color: '#123456', size: 3 });
    });

    const dispatched = namesById(COMMANDS.NativePagedNoteView);
    const names = dispatched.map((d) => d.name);
    expect(names).toContain('setCurrentTool');
    expect(names).toContain('setCurrentColor');
    expect(names).toContain('setCurrentStrokeWidth');
    expect(names).toContain('setInteractionMode');
    expect(names).toContain('setToolConfig');

    // 取最后一次下发：首次挂载会用初始配置先发一轮，断言要落在本次变更上。
    const colorCall = dispatched.filter((d) => d.name === 'setCurrentColor').pop();
    expect(colorCall.args[0]).toBe('#123456');
  });

  it('交互模式按工具解析：lasso -> mixed，pan -> gesture', () => {
    const ref = makeRef();
    const { result } = renderHook(() => useNativeToolbarBridge(ref, 'paged'));

    act(() => {
      result.current.setToolConfig({ tool: 'lasso' });
    });
    let modes = namesById(COMMANDS.NativePagedNoteView)
      .filter((d) => d.name === 'setInteractionMode')
      .map((d) => d.args[0]);
    expect(modes[modes.length - 1]).toBe('mixed');

    act(() => {
      result.current.setToolConfig({ tool: 'pan' });
    });
    modes = namesById(COMMANDS.NativePagedNoteView)
      .filter((d) => d.name === 'setInteractionMode')
      .map((d) => d.args[0]);
    expect(modes[modes.length - 1]).toBe('gesture');
  });

  it('显式 interactionMode 覆盖工具推导值并被归一化', () => {
    const ref = makeRef();
    const { result } = renderHook(() => useNativeToolbarBridge(ref, 'paged'));

    act(() => {
      result.current.setInteractionMode('gesture_only');
    });

    const modes = namesById(COMMANDS.NativePagedNoteView)
      .filter((d) => d.name === 'setInteractionMode')
      .map((d) => d.args[0]);
    expect(modes[modes.length - 1]).toBe('gesture');
  });

  it('工具配置快照里带上手写手感参数', () => {
    const ref = makeRef();
    const { result } = renderHook(() => useNativeToolbarBridge(ref, 'paged'));

    act(() => {
      result.current.setToolConfig({ tool: 'pen', penProfile: 'brush' });
    });

    const configCall = namesById(COMMANDS.NativePagedNoteView)
      .filter((d) => d.name === 'setToolConfig')
      .pop();
    const payload = JSON.parse(configCall.args[0]);
    expect(payload.penProfile).toBe('brush');
    expect(typeof payload.pressureSensitivity).toBe('number');
    expect(typeof payload.smoothing).toBe('number');
    expect(payload.palmRejectionEnabled).toBe(true);
    expect(payload.fingerMode).toBe('gesture_only');
  });

  it('clear 把旧范围字符串归一化成 canonical 值', () => {
    const ref = makeRef();
    const { result } = renderHook(() => useNativeToolbarBridge(ref, 'paged'));

    act(() => {
      result.current.onClear('page');
    });
    let clearCall = namesById(COMMANDS.NativePagedNoteView).find((d) => d.name === 'clear');
    expect(clearCall.args[0]).toBe('current_page');

    act(() => {
      result.current.onClear('document');
    });
    clearCall = namesById(COMMANDS.NativePagedNoteView).filter((d) => d.name === 'clear').pop();
    expect(clearCall.args[0]).toBe('entire_document');
  });

  it('套索选择下发 lassoUpdate / lassoComplete', () => {
    const ref = makeRef();
    const { result } = renderHook(() => useNativeToolbarBridge(ref, 'infinite'));

    act(() => {
      result.current.onLassoSelect([{ x: 1, y: 2 }]);
    });
    act(() => {
      result.current.onLassoComplete(['stroke-1']);
    });

    const dispatched = namesById(COMMANDS.NativeInfiniteCanvasView);
    expect(dispatched.some((d) => d.name === 'lassoUpdate')).toBe(true);
    expect(dispatched.some((d) => d.name === 'lassoComplete')).toBe(true);
  });
});

describe('useNativeToolbarBridge 撤销/重做状态', () => {
  it('原生 historyState 决定 canUndo/canRedo', () => {
    const ref = makeRef();
    const { result, rerender } = renderHook(
      ({ historyState }) => useNativeToolbarBridge(ref, 'paged', { historyState }),
      { initialProps: { historyState: { canUndo: false, canRedo: false } } }
    );

    expect(result.current.canUndo).toBe(false);

    rerender({ historyState: { canUndo: true, canRedo: false } });
    expect(result.current.canUndo).toBe(true);
    expect(result.current.canRedo).toBe(false);
  });

  it('本地撤销后 canRedo 变为 true', () => {
    const ref = makeRef();
    const { result } = renderHook(() =>
      useNativeToolbarBridge(ref, 'paged', { historyState: { canUndo: true, canRedo: false } })
    );

    act(() => {
      result.current.onUndo();
    });

    expect(result.current.canRedo).toBe(true);
    const undoCall = namesById(COMMANDS.NativePagedNoteView).find((d) => d.name === 'undo');
    expect(undoCall).toBeTruthy();
  });

  it('清除后 canUndo 为 true 且 canRedo 复位', () => {
    const ref = makeRef();
    const { result } = renderHook(() =>
      useNativeToolbarBridge(ref, 'paged', { historyState: { canUndo: false, canRedo: true } })
    );

    act(() => {
      result.current.onClear('current_page');
    });

    expect(result.current.canUndo).toBe(true);
    expect(result.current.canRedo).toBe(false);
  });

  it('历史状态变化时回调外部监听者', () => {
    const ref = makeRef();
    const onHistoryStateChange = jest.fn();
    const { rerender } = renderHook(
      ({ historyState }) =>
        useNativeToolbarBridge(ref, 'paged', { historyState, onHistoryStateChange }),
      { initialProps: { historyState: { canUndo: false, canRedo: false } } }
    );

    rerender({ historyState: { canUndo: true, canRedo: false } });

    expect(onHistoryStateChange).toHaveBeenCalledWith(
      expect.objectContaining({ canUndo: true, viewType: 'paged' })
    );
  });
});
