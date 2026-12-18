/**
 * 协作 Hook 消息状态（NA-EXT-10）：
 * - session_state / cursor_update / selection_update 分别落到协作者、光标、选区；
 * - user_left 同时清理光标与选区；
 * - 本地 ObjectId 不创建 WebSocket，直接给出「尚未同步」错误。
 */
import {renderHook, act} from '@testing-library/react-native';
import useCollaboration from '../useCollaboration';

const SERVER_ID = '33333333-3333-5333-8333-333333333333';
const LOCAL_ID = '507f1f77bcf86cd799439011';

class FakeWebSocket {
  static OPEN = 1;
  static CLOSED = 3;
  static instances = [];

  constructor(url) {
    this.url = url;
    this.readyState = 0;
    this.sent = [];
    FakeWebSocket.instances.push(this);
  }

  send(payload) {
    this.sent.push(payload);
  }

  close() {
    this.readyState = FakeWebSocket.CLOSED;
  }
}

describe('useCollaboration 光标/选区', () => {
  const originalWebSocket = global.WebSocket;

  beforeEach(() => {
    FakeWebSocket.instances = [];
    global.WebSocket = FakeWebSocket;
  });

  afterEach(() => {
    global.WebSocket = originalWebSocket;
  });

  test('接收 session_state、光标与选区，离开时一并清理', () => {
    const {result, unmount} = renderHook(() =>
      useCollaboration(SERVER_ID, 'token-1'),
    );

    const ws = FakeWebSocket.instances[0];
    expect(ws.url).toContain(`/ws/notes/${SERVER_ID}/collaborate/`);

    act(() => {
      ws.readyState = FakeWebSocket.OPEN;
      ws.onopen();
    });
    expect(result.current.isConnected).toBe(true);

    act(() => {
      ws.onmessage({
        data: JSON.stringify({
          type: 'session_state',
          users: {u2: {username: 'bob', color: '#FF0000'}},
          cursors: {u2: {position: 4, line: 2, column: 2}},
          selections: {u2: {start: 2, end: 6}},
        }),
      });
    });
    expect(result.current.collaborators.u2.username).toBe('bob');
    expect(result.current.cursors.u2.line).toBe(2);
    expect(result.current.selections.u2).toEqual({start: 2, end: 6});

    act(() => {
      ws.onmessage({
        data: JSON.stringify({
          type: 'cursor_update',
          user_id: 'u2',
          cursor: {position: 9, line: 3, column: 1},
        }),
      });
      ws.onmessage({
        data: JSON.stringify({
          type: 'selection_update',
          user_id: 'u2',
          selection: {start: 3, end: 9},
        }),
      });
    });
    expect(result.current.cursors.u2).toEqual({
      position: 9,
      line: 3,
      column: 1,
    });
    expect(result.current.selections.u2).toEqual({start: 3, end: 9});

    act(() => {
      ws.onmessage({
        data: JSON.stringify({type: 'user_left', user_id: 'u2'}),
      });
    });
    expect(result.current.cursors.u2).toBeUndefined();
    expect(result.current.selections.u2).toBeUndefined();

    unmount();
  });

  test('本地 ObjectId 不建立连接并提示先同步', () => {
    const {result, unmount} = renderHook(() =>
      useCollaboration(LOCAL_ID, 'token-1'),
    );

    expect(FakeWebSocket.instances).toHaveLength(0);
    expect(result.current.error).toBe(
      '笔记尚未同步到服务端，暂时无法协作',
    );
    expect(result.current.isConnecting).toBe(false);

    unmount();
  });

  test('断开后清空远端光标与选区', () => {
    const {result, unmount} = renderHook(() =>
      useCollaboration(SERVER_ID, 'token-1'),
    );
    const ws = FakeWebSocket.instances[0];
    act(() => {
      ws.readyState = FakeWebSocket.OPEN;
      ws.onopen();
      ws.onmessage({
        data: JSON.stringify({
          type: 'session_state',
          users: {u2: {username: 'bob'}},
          cursors: {u2: {line: 1, column: 2}},
          selections: {u2: {start: 1, end: 4}},
        }),
      });
    });

    act(() => {
      result.current.disconnect();
    });
    expect(result.current.cursors).toEqual({});
    expect(result.current.selections).toEqual({});
    expect(result.current.collaborators).toEqual({});

    unmount();
  });
});
