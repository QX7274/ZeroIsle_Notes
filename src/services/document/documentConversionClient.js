/**
 * 文档转换客户端（Word/PPT → PDF）—— 真实后端异步链路
 *
 * 真实契约（见 backend/document_converter/views.py）：
 *   1. POST /api/v1/document-converter/convert/  multipart { file, note_id }
 *      → 202 { success:true, attachment_id, task_id, status_url, message }
 *        （扁平结构，没有 data 包裹，也没有 pdf_base64）
 *   2. GET status_url → { success:true, data: task }
 *        task.status === 'completed' 时可能带 pdf_url / download_mode / filename
 *        task.status === 'failed' 时带 error_message
 *   3. 下载 pdf_url 到本地 DocumentDirectoryPath
 *
 * 这个模块被 documentConversionService 复用；notesApi 里的旧实现保留未动，
 * 以免影响既有 import 导入测试。所有失败都会抛出可显示的错误，绝不返回伪造成功。
 */
import RNFS from 'react-native-fs';
import { API_URL } from '../../config';

export const CONVERT_POLL_INTERVAL_MS = 1500;
export const CONVERT_POLL_MAX_ATTEMPTS = 60; // ≈90s 上限

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * 转换/状态/下载接口都要求鉴权。尽力取到 Bearer token；
 * 取不到则不阻断，交由后端返回 401（避免在读取 token 失败时静默改用匿名请求）。
 */
export const getAuthHeaders = async () => {
  try {
    const tokenService = require('../auth/tokenService').default;
    const tokenData = await tokenService.getAccessToken();
    const token = tokenData && (tokenData.token || tokenData.access_token);
    return token ? { Authorization: `Bearer ${token}` } : {};
  } catch (error) {
    console.warn('获取鉴权令牌失败，转换请求将不带 Authorization:', error && error.message);
    return {};
  }
};

export const resolveAbsoluteUrl = (maybeRelative) => {
  if (!maybeRelative) {
    return maybeRelative;
  }
  if (/^https?:\/\//i.test(maybeRelative)) {
    return maybeRelative;
  }
  return `${API_URL}${maybeRelative.startsWith('/') ? '' : '/'}${maybeRelative}`;
};

const readErrorText = async (response) => {
  try {
    return await response.text();
  } catch (e) {
    return '无法读取错误信息';
  }
};

/**
 * 轮询转换任务，直到 completed（返回 task）或 failed/超时（抛错）。
 * @param {string} taskId
 * @param {string} [statusUrl]
 * @param {object} authHeaders
 * @param {object} [options]
 * @param {(p:{stage:string,progress:number,message:string})=>void} [options.onProgress]
 * @param {{aborted:boolean}} [options.signal]
 * @param {number} [options.pollIntervalMs]
 * @param {number} [options.maxPollAttempts]
 */
export const pollConversionTask = async (taskId, statusUrl, authHeaders, options = {}) => {
  const {
    onProgress = null,
    signal = null,
    pollIntervalMs = CONVERT_POLL_INTERVAL_MS,
    maxPollAttempts = CONVERT_POLL_MAX_ATTEMPTS,
  } = options;

  const url =
    resolveAbsoluteUrl(statusUrl) ||
    `${API_URL}/api/v1/document-converter/status/${taskId}/`;

  for (let attempt = 0; attempt < maxPollAttempts; attempt += 1) {
    if (signal && signal.aborted) {
      throw new Error('转换已取消');
    }

    const response = await fetch(url, { method: 'GET', headers: authHeaders });
    if (!response.ok) {
      const errorText = await readErrorText(response);
      throw new Error(`查询转换任务状态失败 (${response.status}): ${errorText}`);
    }

    const payload = await response.json();
    if (!payload || payload.success === false) {
      throw new Error(
        (payload && (payload.error || payload.message)) || '转换任务状态查询失败',
      );
    }

    // 后端返回 { success, data: task }；兼容直接返回 task 的情况
    const task = payload.data || payload;
    const status = task && task.status;

    if (onProgress) {
      const reported = typeof task?.progress === 'number' ? task.progress : null;
      // 状态查询阶段映射到 40% ~ 85%，避免进度条倒退回上传阶段
      const mapped = reported != null
        ? 40 + Math.round((Math.max(0, Math.min(100, reported)) / 100) * 45)
        : 50;
      onProgress({
        stage: 'processing',
        progress: Math.min(mapped, 85),
        message: status === 'failed' ? '转换失败' : '服务器正在转换文档...',
      });
    }

    if (status === 'completed') {
      return task;
    }
    if (status === 'failed') {
      throw new Error(task.error_message || task.error || '文档转换任务失败');
    }

    if (attempt < maxPollAttempts - 1) {
      await sleep(pollIntervalMs);
    }
  }

  throw new Error(`文档转换超时（已轮询 ${maxPollAttempts} 次仍未完成）`);
};

/**
 * 上传文件 → 202 异步任务 → 轮询 → 下载 PDF 到本地。
 *
 * @returns {Promise<{pdfPath:string, pdfFileName:string, task:object, attachmentId:string|null}>}
 * @throws {Error} 缺 note_id、提交失败、任务 failed、缺 task_id、缺 pdf_url、下载失败
 */
export const convertDocumentToPdf = async ({
  uploadUri,
  fileName,
  mimeType,
  serverNoteId,
  onProgress = null,
  signal = null,
  pollIntervalMs,
  maxPollAttempts,
}) => {
  if (!serverNoteId) {
    throw new Error('缺少 note_id：文档转换需要先把笔记同步到服务器');
  }
  if (!uploadUri || !fileName) {
    throw new Error('缺少待转换文件路径或文件名');
  }

  const authHeaders = await getAuthHeaders();

  const uploadFormData = new FormData();
  uploadFormData.append('file', { uri: uploadUri, type: mimeType, name: fileName });
  // 后端要求 note_id 指向服务端已存在的 Note（Note.objects.get(id=note_id, user=request.user)）
  uploadFormData.append('note_id', String(serverNoteId));

  if (onProgress) {
    onProgress({ stage: 'uploading', progress: 15, message: '正在上传文件...' });
  }

  let response;
  try {
    response = await fetch(`${API_URL}/api/v1/document-converter/convert/`, {
      method: 'POST',
      headers: authHeaders,
      // 不要手动设置 Content-Type，交给 fetch 生成 multipart boundary
      body: uploadFormData,
      signal: signal || undefined,
    });
  } catch (error) {
    if (error && error.name === 'AbortError') {
      throw new Error('转换已取消');
    }
    throw new Error(`网络请求失败，请检查网络连接和后端服务（${API_URL}）: ${error.message}`);
  }

  if (!response.ok) {
    const errorText = await readErrorText(response);
    throw new Error(`后端转换失败 (${response.status}): ${errorText}`);
  }

  const accepted = await response.json();
  if (!accepted || accepted.success === false) {
    throw new Error((accepted && accepted.error) || '文档转换任务提交失败');
  }

  const taskId = accepted.task_id;
  if (!taskId) {
    throw new Error('转换任务已提交但响应缺少 task_id（契约异常，见 docs/API契约缺陷池.md）');
  }
  const attachmentId = accepted.attachment_id || null;

  if (onProgress) {
    onProgress({ stage: 'processing', progress: 40, message: '服务器正在处理...' });
  }

  const task = await pollConversionTask(taskId, accepted.status_url, authHeaders, {
    onProgress,
    signal,
    pollIntervalMs,
    maxPollAttempts,
  });

  if (!task.pdf_url) {
    throw new Error('转换任务已完成但响应缺少 pdf_url，无法下载结果（见 docs/API契约缺陷池.md）');
  }

  const pdfFileName = fileName.replace(/\.(docx?|pptx?)$/i, '.pdf');
  const pdfPath = `${RNFS.DocumentDirectoryPath}/${pdfFileName}`;

  if (onProgress) {
    onProgress({ stage: 'downloading', progress: 90, message: '正在下载PDF...' });
  }

  const downloadJob = RNFS.downloadFile({
    fromUrl: resolveAbsoluteUrl(task.pdf_url),
    toFile: pdfPath,
    // 预签名 URL 公开可下载；本地下载模式需要鉴权头
    headers: task.download_mode === 'presigned' ? {} : authHeaders,
  });
  if (!downloadJob || !downloadJob.promise) {
    throw new Error('无法启动转换结果下载');
  }
  const downloadResult = await downloadJob.promise;
  if (!downloadResult || (downloadResult.statusCode && downloadResult.statusCode >= 400)) {
    throw new Error(
      `下载转换后的PDF失败 (statusCode=${downloadResult && downloadResult.statusCode})`,
    );
  }

  if (onProgress) {
    onProgress({ stage: 'complete', progress: 100, message: '转换完成！' });
  }

  return { pdfPath, pdfFileName, task, attachmentId };
};

export default {
  CONVERT_POLL_INTERVAL_MS,
  CONVERT_POLL_MAX_ATTEMPTS,
  getAuthHeaders,
  resolveAbsoluteUrl,
  pollConversionTask,
  convertDocumentToPdf,
};
