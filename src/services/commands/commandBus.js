/**
 * 命令面板全局事件总线（轻量、无 Redux 依赖）：
 * - openCommandPalette：任何页面/设置项都可唤起全局命令面板；
 * - Home 命令：首页头部/弹窗相关动作由 HomeScreen 订阅执行，未挂载时先入队，
 *   HomeScreen 挂载后立即消费，避免「切换 Tab 后命令丢失」。
 */

const openListeners = new Set();
const homeListeners = new Set();
let pendingHomeCommands = [];

export const subscribeOpenCommandPalette = listener => {
  if (typeof listener !== 'function') {
    return () => {};
  }
  openListeners.add(listener);
  return () => {
    openListeners.delete(listener);
  };
};

export const openCommandPalette = () => {
  openListeners.forEach(listener => {
    try {
      listener();
    } catch (error) {
      // 单个监听器异常不能影响其他入口。
    }
  });
};

export const subscribeHomeCommands = listener => {
  if (typeof listener !== 'function') {
    return () => {};
  }
  homeListeners.add(listener);
  if (pendingHomeCommands.length > 0) {
    const queue = pendingHomeCommands;
    pendingHomeCommands = [];
    queue.forEach(action => {
      try {
        listener(action);
      } catch (error) {
        // 忽略单次执行错误，保留其他队列消费。
      }
    });
  }
  return () => {
    homeListeners.delete(listener);
  };
};

export const dispatchHomeCommand = action => {
  if (!action) {
    return;
  }
  if (homeListeners.size === 0) {
    pendingHomeCommands.push(action);
    return;
  }
  homeListeners.forEach(listener => {
    try {
      listener(action);
    } catch (error) {
      // 同上：不让一个监听器训练失败中断其他监听器。
    }
  });
};

/** 测试用：清空监听器与队列。 */
export const resetCommandBusForTests = () => {
  openListeners.clear();
  homeListeners.clear();
  pendingHomeCommands = [];
};

export default {
  subscribeOpenCommandPalette,
  openCommandPalette,
  subscribeHomeCommands,
  dispatchHomeCommand,
  resetCommandBusForTests,
};
