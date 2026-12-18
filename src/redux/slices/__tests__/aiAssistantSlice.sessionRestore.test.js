/**
 * AUD-B-008：流式回复不落库、每次启动新建会话的回归。
 * 用内存对象模拟 Realm StorageItem，验证：
 * - loadChatHistory 未指定会话时恢复最近一次会话；
 * - 流式完成回调把最终回复写入该会话。
 */
jest.mock('../../../services/api', () => ({
  aiAssistantApi: {
    sendStreamChatMessage: jest.fn(),
    sendChatMessage: jest.fn(),
    getAvailableModels: jest.fn(),
    resetSession: jest.fn(),
  },
}));

jest.mock('../../../services/database/realmService', () => {
  const items = [];
  return {
    __esModule: true,
    __items: items,
    default: {
      getRealm: jest.fn(async () => ({
        objects: () => ({filtered: () => items}),
        write: callback => callback(),
        create: (_model, value) => {
          items.push(value);
        },
      })),
    },
  };
});

import { configureStore } from '@reduxjs/toolkit';
import reducer, { loadChatHistory, sendMessage } from '../aiAssistantSlice';
import { aiAssistantApi } from '../../../services/api';

const realmMock = require('../../../services/database/realmService');
const storageItems = realmMock.__items;

const makeStore = () => configureStore({reducer: {aiAssistant: reducer}});

const seedHistory = history => {
  storageItems.push({
    key: 'ai_chat_history',
    value: JSON.stringify(history),
  });
};

describe('aiAssistant session restore (AUD-B-008)', () => {
  beforeEach(() => {
    storageItems.length = 0;
    jest.clearAllMocks();
  });

  test('未指定 sessionId 时恢复最近一次会话，而不是新建', async () => {
    seedHistory({
      '1000': [{id: 'm-old', text: '旧会话', sender: 'user'}],
      '2000': [{id: 'm-new', text: '新会话', sender: 'user'}],
    });
    const store = makeStore();

    const payload = await store.dispatch(loadChatHistory()).unwrap();

    expect(payload.sessionId).toBe('2000');
    expect(payload.messages.map(m => m.text)).toEqual(['新会话']);
    expect(store.getState().aiAssistant.messages.map(m => m.text)).toEqual(['新会话']);
  });

  test('流式完成回调把最终回复写入会话历史', async () => {
    let onComplete;
    aiAssistantApi.sendStreamChatMessage.mockImplementation(
      (_chatData, _onMessage, complete) => {
        onComplete = complete;
        return {controller: {stop: jest.fn()}};
      }
    );
    const store = makeStore();

    await store.dispatch(
      sendMessage({message: '你好', history: [], sessionId: '3000'})
    );
    onComplete('这是最终回复');
    await new Promise(resolve => setTimeout(resolve, 0));

    const item = storageItems.find(entry => entry.key === 'ai_chat_history');
    expect(item).toBeTruthy();
    const history = JSON.parse(item.value);
    const session = history['3000'];
    expect(session.some(m => m.sender === 'user' && m.text === '你好')).toBe(true);
    expect(
      session.some(m => m.sender === 'assistant' && m.text === '这是最终回复')
    ).toBe(true);
  });
});
