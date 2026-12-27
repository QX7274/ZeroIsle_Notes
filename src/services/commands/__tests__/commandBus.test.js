import {
  dispatchHomeCommand,
  openCommandPalette,
  resetCommandBusForTests,
  subscribeHomeCommands,
  subscribeOpenCommandPalette,
} from '../commandBus';

describe('commandBus', () => {
  beforeEach(() => {
    resetCommandBusForTests();
  });

  test('openCommandPalette 通知所有监听器，取消后不再通知', () => {
    const first = jest.fn();
    const second = jest.fn();
    const unsubscribe = subscribeOpenCommandPalette(first);
    subscribeOpenCommandPalette(second);
    openCommandPalette();
    expect(first).toHaveBeenCalledTimes(1);
    expect(second).toHaveBeenCalledTimes(1);
    unsubscribe();
    openCommandPalette();
    expect(first).toHaveBeenCalledTimes(1);
    expect(second).toHaveBeenCalledTimes(2);
  });

  test('Home 命令在无监听器时排队，订阅后立即消费', () => {
    dispatchHomeCommand({ type: 'handler', handler: 'openQuickCapture' });
    const listener = jest.fn();
    subscribeHomeCommands(listener);
    expect(listener).toHaveBeenCalledWith({ type: 'handler', handler: 'openQuickCapture' });
    dispatchHomeCommand({ type: 'home-filter', filter: 'favorite' });
    expect(listener).toHaveBeenCalledTimes(2);
  });

  test('单个监听器异常不影响其他监听器', () => {
    const bad = jest.fn(() => {
      throw new Error('boom');
    });
    const good = jest.fn();
    subscribeHomeCommands(bad);
    subscribeHomeCommands(good);
    dispatchHomeCommand({ type: 'handler', handler: 'createCanvas' });
    expect(good).toHaveBeenCalledTimes(1);
  });
});
