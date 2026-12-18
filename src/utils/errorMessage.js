/**
 * 可执行的错误提示（NA-UX-13）。
 *
 * 笔记域各屏此前直接展示 `error.message`：axios 的 401/403/404/500 会原样
 * 落到「Request failed with status code xxx」这种英文技术文案，用户不知道
 * 是登录失效、无权限、内容被删还是服务端故障，也不知道能不能重试。
 *
 * 这里把 Axios/Realm/未知错误统一映射成中文提示，并给出是否值得重试：
 * - 离线/超时/5xx/429：可重试；
 * - 401/403/404/409：重试无意义，提示用户登录、换账号、刷新或接受内容已删。
 */

export const ERROR_KINDS = {
  OFFLINE: 'offline',
  TIMEOUT: 'timeout',
  UNAUTHORIZED: 'unauthorized',
  FORBIDDEN: 'forbidden',
  NOT_FOUND: 'not_found',
  CONFLICT: 'conflict',
  RATE_LIMITED: 'rate_limited',
  SERVER: 'server',
  CLIENT: 'client',
  UNKNOWN: 'unknown',
};

const RETRYABLE_KINDS = new Set([
  ERROR_KINDS.OFFLINE,
  ERROR_KINDS.TIMEOUT,
  ERROR_KINDS.RATE_LIMITED,
  ERROR_KINDS.SERVER,
  ERROR_KINDS.UNKNOWN,
]);

const CHINESE_PATTERN = /[一-龥]/;

const readStatus = error => {
  const raw =
    (error && error.response && (error.response.status || error.response.statusCode)) ||
    (error && (error.status || error.statusCode));
  const status = Number(raw);
  return Number.isFinite(status) && status > 0 ? status : null;
};

const readServerMessage = error => {
  const data = error && error.response && error.response.data;
  if (!data) {
    return '';
  }
  if (typeof data === 'string') {
    return data.trim();
  }
  const candidates = [data.message, data.error, data.detail];
  for (const candidate of candidates) {
    if (typeof candidate === 'string' && candidate.trim()) {
      return candidate.trim();
    }
  }
  return '';
};

const isTimeoutError = error => {
  if (!error) {
    return false;
  }
  if (error.isTimeoutError === true) {
    return true;
  }
  if (error.code === 'ETIMEDOUT' || error.code === 'ECONNABORTED') {
    return true;
  }
  return /timeout|超时/i.test(String(error.message || ''));
};

const isOfflineError = error => {
  if (!error) {
    return false;
  }
  if (error.isOfflineError === true || error.offline === true) {
    return true;
  }
  if (error.response) {
    return false;
  }
  if (error.code) {
    const offlineCodes = [
      'NETWORK_ERROR',
      'ECONNREFUSED',
      'ENOTFOUND',
      'ERR_NETWORK',
      'ERR_INTERNET_DISCONNECTED',
    ];
    if (offlineCodes.includes(error.code)) {
      return true;
    }
  }
  if (error.request) {
    return true;
  }
  return /network request failed|network error|offline|no internet|网络连接失败|网络连接不可用/i.test(
    String(error.message || ''),
  );
};

const pickChineseMessage = (...candidates) => {
  for (const candidate of candidates) {
    if (typeof candidate === 'string' && candidate.trim() && CHINESE_PATTERN.test(candidate)) {
      return candidate.trim();
    }
  }
  return '';
};

const result = (kind, message, status = null) => ({
  kind,
  message,
  status,
  retryable: RETRYABLE_KINDS.has(kind),
});

/**
 * @param {*} error Axios 错误、Realm 错误或普通 Error
 * @param {{action?: string}} [options] action 用于兜底文案，如「加载笔记列表」
 * @returns {{kind: string, message: string, status: number|null, retryable: boolean}}
 */
export const describeError = (error, { action = '操作' } = {}) => {
  const status = readStatus(error);

  if (status) {
    switch (status) {
      case 401:
        return result(ERROR_KINDS.UNAUTHORIZED, '登录状态已失效，请重新登录', status);
      case 403:
        return result(ERROR_KINDS.FORBIDDEN, '没有权限执行此操作', status);
      case 404:
        return result(ERROR_KINDS.NOT_FOUND, '请求的内容不存在或已被删除', status);
      case 409:
        return result(ERROR_KINDS.CONFLICT, '内容已在其他设备更新，请刷新后重试', status);
      case 429:
        return result(ERROR_KINDS.RATE_LIMITED, '操作过于频繁，请稍后重试', status);
      default:
        break;
    }
    if (status >= 500) {
      return result(ERROR_KINDS.SERVER, '服务器暂时不可用，请稍后重试', status);
    }
    if (status >= 400) {
      const serverMessage = pickChineseMessage(
        readServerMessage(error),
        error && error.message,
      );
      return result(
        ERROR_KINDS.CLIENT,
        serverMessage || '请求未能完成，请检查后重试',
        status,
      );
    }
  }

  if (isTimeoutError(error)) {
    return result(ERROR_KINDS.TIMEOUT, '请求超时，请检查网络后重试');
  }

  if (isOfflineError(error)) {
    return result(ERROR_KINDS.OFFLINE, '网络连接不可用，请检查网络后重试');
  }

  const rawMessage = String((error && error.message) || '').trim();
  if (CHINESE_PATTERN.test(rawMessage)) {
    return result(ERROR_KINDS.UNKNOWN, rawMessage);
  }

  return result(ERROR_KINDS.UNKNOWN, `${action}失败，请重试`);
};

export default describeError;
