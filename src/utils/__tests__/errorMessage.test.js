/**
 * 错误分类（NA-UX-13）：401/403/404/409/429/5xx/超时/离线/未知。
 */
import { describeError, ERROR_KINDS } from '../errorMessage';

const axiosError = (status, overrides = {}) => {
  const error = new Error(`Request failed with status code ${status}`);
  error.response = { status, data: overrides.data };
  return Object.assign(error, overrides.error || {});
};

describe('describeError', () => {
  test('401/403/404/409/429 给出不可重试的明确提示', () => {
    expect(describeError(axiosError(401))).toEqual(
      expect.objectContaining({
        kind: ERROR_KINDS.UNAUTHORIZED,
        message: '登录状态已失效，请重新登录',
        retryable: false,
        status: 401,
      }),
    );
    expect(describeError(axiosError(403))).toEqual(
      expect.objectContaining({
        kind: ERROR_KINDS.FORBIDDEN,
        message: '没有权限执行此操作',
        retryable: false,
      }),
    );
    expect(describeError(axiosError(404))).toEqual(
      expect.objectContaining({
        kind: ERROR_KINDS.NOT_FOUND,
        message: '请求的内容不存在或已被删除',
        retryable: false,
      }),
    );
    expect(describeError(axiosError(409))).toEqual(
      expect.objectContaining({
        kind: ERROR_KINDS.CONFLICT,
        message: '内容已在其他设备更新，请刷新后重试',
        retryable: false,
      }),
    );
    expect(describeError(axiosError(429))).toEqual(
      expect.objectContaining({
        kind: ERROR_KINDS.RATE_LIMITED,
        retryable: true,
      }),
    );
  });

  test('5xx 与 400 分类，400 优先展示后端中文 message', () => {
    expect(describeError(axiosError(500))).toEqual(
      expect.objectContaining({
        kind: ERROR_KINDS.SERVER,
        message: '服务器暂时不可用，请稍后重试',
        retryable: true,
      }),
    );
    expect(
      describeError(axiosError(400, { data: { message: '标题不能为空' } })),
    ).toEqual(
      expect.objectContaining({
        kind: ERROR_KINDS.CLIENT,
        message: '标题不能为空',
        retryable: false,
      }),
    );
    // 后端没有中文消息时，不能把 axios 英文原文抛给用户
    expect(describeError(axiosError(400))).toEqual(
      expect.objectContaining({
        kind: ERROR_KINDS.CLIENT,
        message: '请求未能完成，请检查后重试',
      }),
    );
  });

  test('超时与离线不依赖 HTTP 状态', () => {
    const timeout = new Error('timeout of 15000ms exceeded');
    timeout.code = 'ECONNABORTED';
    expect(describeError(timeout)).toEqual(
      expect.objectContaining({
        kind: ERROR_KINDS.TIMEOUT,
        message: '请求超时，请检查网络后重试',
        retryable: true,
      }),
    );

    const offline = new Error('Network Error');
    offline.request = {};
    expect(describeError(offline)).toEqual(
      expect.objectContaining({
        kind: ERROR_KINDS.OFFLINE,
        message: '网络连接不可用，请检查网络后重试',
        retryable: true,
      }),
    );

    const flaggedOffline = Object.assign(new Error('x'), {
      isOfflineError: true,
    });
    expect(describeError(flaggedOffline).kind).toBe(ERROR_KINDS.OFFLINE);
  });

  test('本地中文错误原样保留，英文/空错误按动作兜底', () => {
    expect(describeError(new Error('保存失败，请检查存储空间'))).toEqual(
      expect.objectContaining({
        kind: ERROR_KINDS.UNKNOWN,
        message: '保存失败，请检查存储空间',
        retryable: true,
      }),
    );
    expect(
      describeError(new Error('Realm already closed'), { action: '加载笔记列表' }),
    ).toEqual(
      expect.objectContaining({
        message: '加载笔记列表失败，请重试',
      }),
    );
    expect(describeError(null, { action: '加载回收站' })).toEqual(
      expect.objectContaining({
        message: '加载回收站失败，请重试',
      }),
    );
  });

  test('timeout 标记优先于 request 的离线判定', () => {
    const timeout = Object.assign(new Error('timeout'), {
      request: {},
      isTimeoutError: true,
    });
    expect(describeError(timeout).kind).toBe(ERROR_KINDS.TIMEOUT);
  });
});
