import api from './authService';

/**
 * AUD-H-006：带鉴权的文件下载。
 *
 * 各导出/下载功能此前直接用 `window.open('/api/...')`：
 * 新窗口是一次**不带 Authorization 头**的普通 GET，而后端所有导出接口
 * 都要求 IsAuthenticated —— 用户看到的是新标签页里的 401 JSON，
 * 文件永远不会下载，且页面这边完全感知不到失败（window.open 不返回错误）。
 *
 * 这里改用 axios 实例（请求拦截器会自动带 Bearer Token）取 blob，
 * 再由浏览器触发一次本地保存；失败会真正 reject，页面可以提示。
 */

// axios 的 baseURL 已经是 `${API_URL}/api`，若 URL 以 /api 开头必须去掉，
// 否则会拼成 /api/api/...（与主 App 的二次前缀问题同类）。
const stripApiPrefix = url => (url.startsWith('/api/') ? url.slice(4) : url);

const parseFilename = (contentDisposition, fallback) => {
  if (!contentDisposition) {
    return fallback;
  }
  const match = /filename\*?=(?:UTF-8'')?["']?([^"';]+)/i.exec(contentDisposition);
  if (!match || !match[1]) {
    return fallback;
  }
  try {
    return decodeURIComponent(match[1].trim());
  } catch (error) {
    return match[1].trim();
  }
};

export const saveBlob = (blob, filename) => {
  const objectUrl = window.URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = objectUrl;
  link.download = filename || 'download';
  link.style.display = 'none';
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  // 立即 revoke 会让部分浏览器取消下载，推迟一帧后再释放。
  window.setTimeout(() => window.URL.revokeObjectURL(objectUrl), 0);
};

export const downloadUrlWithAuth = async (url, fallbackName = 'download') => {
  const response = await api.get(stripApiPrefix(url), {
    responseType: 'blob',
  });
  const payload = response.data;
  const blob = payload instanceof Blob ? payload : new Blob([payload]);
  const filename = parseFilename(
    response.headers?.['content-disposition'],
    fallbackName
  );
  saveBlob(blob, filename);
  return { status: 'success', filename };
};

export const downloadJsonWithAuth = (data, filename = 'export.json') => {
  const blob = new Blob([JSON.stringify(data, null, 2)], {
    type: 'application/json;charset=utf-8',
  });
  saveBlob(blob, filename);
  return { status: 'success', filename };
};
