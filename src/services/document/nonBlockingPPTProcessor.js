/**
 * 非阻塞 PPT 处理服务
 *
 * 真实链路（与后端契约一致，见 docs/API契约缺陷池.md）：
 *   1. 校验本地 PPT 文件；
 *   2. 创建本地笔记并落 Realm（pending 状态）；
 *   3. pushNoteSafe 上行，拿到服务端 note id（转换接口的 note_id 必须指向服务端已存在笔记）；
 *   4. POST /api/v1/document-converter/convert/（multipart file + note_id）→ 202 + task_id；
 *   5. 轮询 status_url 直到 completed，拿到 pdf_url；
 *   6. 下载 PDF 到本地；
 *   7. 回写本地笔记（pdfPath / file_uri 指向 PDF、状态 completed），返回 onComplete。
 *
 * 重要：离线或后端不可用时**必须**走 onError，绝不再伪造“已保存成功”而实际没有 PDF。
 */

import { InteractionManager, Platform } from 'react-native';
import RNFS from 'react-native-fs';
import realmService from '../database/realmService';
import { pushNoteSafe, toServerNoteId } from '../notes/noteUplink';
import { withPreviewMetadata } from '../../models/utils/notePreview';
import { API_URL } from '../../config';

const CONVERT_POLL_INTERVAL_MS = 1500;
const CONVERT_POLL_MAX_ATTEMPTS = 60; // ≈90s 上限

const PPT_MIME = {
  pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  ppt: 'application/vnd.ms-powerpoint',
};

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

class NonBlockingPPTProcessor {
  constructor() {
    this.isProcessing = false;
    this.currentTask = null;
    // 可注入轮询参数（测试里置 0 避免真实等待）
    this.pollIntervalMs = CONVERT_POLL_INTERVAL_MS;
    this.pollMaxAttempts = CONVERT_POLL_MAX_ATTEMPTS;
  }

  /**
   * 非阻塞方式处理 PPT 导入
   * @param {Object} documentInfo - 文档信息
   * @param {Function} onProgress - 进度回调 ({ stage, progress, message })
   * @param {Function} onComplete - 完成回调 ({ success, data, message })
   * @param {Function} onError - 错误回调 (Error)
   */
  async processPPTImport(documentInfo, onProgress, onComplete, onError) {
    if (this.isProcessing) {
      console.warn('NonBlockingPPTProcessor: 已有PPT处理任务在进行中');
      return;
    }

    this.isProcessing = true;
    this.currentTask = {
      documentInfo,
      startTime: Date.now(),
    };

    const runImport = async () => {
      try {
        console.log('NonBlockingPPTProcessor: 开始处理PPT导入:', documentInfo);
        const result = await this.runImport(documentInfo, onProgress);
        this.currentTask.result = result;

        if (onProgress) {
          onProgress({ stage: 'completed', progress: 100, message: 'PPT转换完成' });
        }
        console.log('NonBlockingPPTProcessor: PPT处理完成');
        if (onComplete) {
          onComplete(result);
        }
      } catch (error) {
        console.error('NonBlockingPPTProcessor: PPT处理失败:', error);
        if (onError) {
          onError(error);
        }
      } finally {
        this.isProcessing = false;
        this.currentTask = null;
      }
    };

    // 使用 InteractionManager 确保在交互完成后执行，避免阻塞 UI
    InteractionManager.runAfterInteractions(runImport);
  }

  /**
   * 真实导入链路（可独立测试）
   */
  async runImport(documentInfo, onProgress) {
    this.reportProgress(onProgress, 'preparing', 10, '准备处理PPT文件...');

    this.reportProgress(onProgress, 'validating', 15, '验证文件完整性...');
    const isValid = await this.validatePPTFile(documentInfo);
    if (!isValid) {
      throw new Error('文件格式错误：PPT文件无效或已损坏，请重新选择');
    }

    const realm = await this.getRealmSafe();
    const noteData = this.buildInitialNote(documentInfo);

    // 落库（pending 状态）
    const savedPlain = await this.persistNote(realm, noteData);
    console.log('NonBlockingPPTProcessor: 本地笔记已创建:', noteData._id);

    // 上行到服务端，拿到 note id（转换接口要求 note_id 指向服务端已存在笔记）
    this.reportProgress(onProgress, 'uploading', 25, '正在同步笔记到服务端...');
    let pushResult;
    try {
      pushResult = await pushNoteSafe(savedPlain, realm);
    } catch (error) {
      pushResult = { pushed: false, reason: 'error' };
    }
    if (!pushResult || !pushResult.pushed) {
      await this.removeNoteQuietly(realm, noteData._id);
      throw this.buildNetworkUnavailableError(pushResult && pushResult.reason);
    }
    const serverNoteId = pushResult.serverId || toServerNoteId(noteData._id);

    // 上传 + 后端转换 + 轮询 + 下载 PDF
    let converted;
    try {
      converted = await this.convertToPdf({ documentInfo, serverNoteId, onProgress });
    } catch (error) {
      // 转换/下载失败：回滚本地刚建的笔记，避免留下“没有 PDF 的假笔记”
      await this.removeNoteQuietly(realm, noteData._id);
      throw error;
    }

    // 回写本地：pdfPath / 文件字段指向 PDF，状态 completed
    const finalNote = this.buildFinalNote(noteData, converted, serverNoteId);
    const finalPlain = await this.persistNote(realm, finalNote);
    console.log('NonBlockingPPTProcessor: 本地笔记已更新为PDF:', finalPlain && finalPlain._id);

    return {
      success: true,
      data: finalPlain,
      message: 'PPT已转换为PDF并导入',
      isOffline: false,
    };
  }

  reportProgress(onProgress, stage, progress, message) {
    if (onProgress) {
      onProgress({ stage, progress, message });
    }
  }

  /**
   * 上传文件到后端转换服务（带 note_id），轮询任务，下载 PDF 到本地。
   * @returns {Promise<{pdfPath:string, pdfFileName:string, task:Object}>}
   */
  async convertToPdf({ documentInfo, serverNoteId, onProgress }) {
    const authHeaders = await this.getAuthHeaders();

    const fileName = documentInfo && documentInfo.name ? documentInfo.name : 'PPT演示文稿.pptx';
    const originalType = this.getOriginalType(documentInfo, fileName);
    const mimeType = PPT_MIME[originalType] || PPT_MIME.pptx;
    const uploadUri = this.resolveUploadUri(documentInfo);

    const uploadFormData = new FormData();
    uploadFormData.append('file', { uri: uploadUri, type: mimeType, name: fileName });
    // 后端要求 note_id 指向服务端已存在的 Note（Note.objects.get(id=note_id, user=request.user)）
    if (serverNoteId) {
      uploadFormData.append('note_id', serverNoteId);
    }

    this.reportProgress(onProgress, 'uploading', 30, '正在上传PPT文件到后端...');

    let response;
    try {
      response = await fetch(`${API_URL}/api/v1/document-converter/convert/`, {
        method: 'POST',
        headers: authHeaders,
        // 不要手动设置 Content-Type，交给 fetch 生成 multipart boundary
        body: uploadFormData,
      });
    } catch (error) {
      throw this.buildNetworkUnavailableError('network', error);
    }

    if (!response.ok) {
      let errorText = '';
      try {
        errorText = await response.text();
      } catch (e) {
        errorText = '无法读取错误信息';
      }
      throw new Error(`PPT转换失败（后端返回 ${response.status}）：${errorText || '未知错误'}`);
    }

    let accepted;
    try {
      accepted = await response.json();
    } catch (e) {
      throw new Error('PPT转换失败：后端响应不是有效的 JSON');
    }
    if (!accepted || accepted.success === false) {
      throw new Error((accepted && (accepted.error || accepted.message)) || 'PPT转换任务提交失败');
    }
    const taskId = accepted.task_id;
    if (!taskId) {
      throw new Error('PPT转换任务已提交但响应缺少 task_id（接口契约异常）');
    }

    this.reportProgress(onProgress, 'converting', 45, '后端正在转换PPT为PDF...');
    const task = await this.pollConversionTask(taskId, accepted.status_url, authHeaders, onProgress);

    if (!task.pdf_url) {
      throw new Error('PPT转换已完成但响应缺少 pdf_url，无法下载PDF');
    }

    const pdfFileName = fileName.replace(/\.(docx?|pptx?)$/i, '.pdf');
    const pdfPath = `${RNFS.DocumentDirectoryPath}/${pdfFileName}`;

    this.reportProgress(onProgress, 'downloading', 90, '正在下载转换后的PDF...');

    let downloadJob;
    try {
      downloadJob = RNFS.downloadFile({
        fromUrl: this.resolveAbsoluteUrl(task.pdf_url),
        toFile: pdfPath,
        // 预签名 URL 公开可下载；本地下载模式需要鉴权头
        headers: task.download_mode === 'presigned' ? {} : authHeaders,
      });
    } catch (error) {
      throw new Error(`下载转换后的PDF失败：${error.message}`);
    }
    if (!downloadJob || !downloadJob.promise) {
      throw new Error('无法启动转换结果下载');
    }
    const downloadResult = await downloadJob.promise;
    if (!downloadResult || (downloadResult.statusCode && downloadResult.statusCode >= 400)) {
      throw new Error(`下载转换后的PDF失败（statusCode=${downloadResult && downloadResult.statusCode}）`);
    }

    return { pdfPath, pdfFileName, task };
  }

  /**
   * 轮询转换任务，直到 completed（返回任务对象）或 failed/超时（抛错）
   */
  async pollConversionTask(taskId, statusUrl, authHeaders, onProgress) {
    const url =
      this.resolveAbsoluteUrl(statusUrl) ||
      `${API_URL}/api/v1/document-converter/status/${taskId}/`;

    for (let attempt = 0; attempt < this.pollMaxAttempts; attempt += 1) {
      let response;
      try {
        response = await fetch(url, { method: 'GET', headers: authHeaders });
      } catch (error) {
        throw this.buildNetworkUnavailableError('network', error);
      }

      if (!response.ok) {
        let errorText = '';
        try {
          errorText = await response.text();
        } catch (e) {
          errorText = '无法读取错误信息';
        }
        throw new Error(`查询PPT转换状态失败（${response.status}）：${errorText || '未知错误'}`);
      }

      const payload = await response.json();
      if (!payload || payload.success === false) {
        throw new Error(
          (payload && (payload.error || payload.message)) || 'PPT转换状态查询失败',
        );
      }

      // 后端返回 { success, data: task }；兼容直接返回 task 的情况
      const task = payload.data || payload;
      const status = task && task.status;

      if (status === 'completed') {
        return task;
      }
      if (status === 'failed') {
        throw new Error(task.error_message || task.error || 'PPT转换任务失败');
      }

      if (onProgress) {
        const pct = Math.min(85, 50 + (attempt + 1) * 2);
        onProgress({ stage: 'converting', progress: pct, message: '后端正在转换PPT为PDF...' });
      }

      if (attempt < this.pollMaxAttempts - 1) {
        await sleep(this.pollIntervalMs);
      }
    }

    throw new Error(`PPT转换超时（已轮询 ${this.pollMaxAttempts} 次仍未完成）`);
  }

  async getAuthHeaders() {
    try {
      const tokenService = require('../auth/tokenService').default;
      const tokenData = await tokenService.getAccessToken();
      const token = tokenData && (tokenData.token || tokenData.access_token);
      return token ? { Authorization: `Bearer ${token}` } : {};
    } catch (error) {
      console.warn('NonBlockingPPTProcessor: 获取鉴权令牌失败，转换请求将不带 Authorization');
      return {};
    }
  }

  resolveAbsoluteUrl(maybeRelative) {
    if (!maybeRelative) {
      return maybeRelative;
    }
    if (/^https?:\/\//i.test(maybeRelative)) {
      return maybeRelative;
    }
    return `${API_URL}${maybeRelative.startsWith('/') ? '' : '/'}${maybeRelative}`;
  }

  resolveUploadUri(documentInfo) {
    let uri = (documentInfo && (documentInfo.localPath || documentInfo.uri)) || '';
    if (
      Platform.OS === 'android' &&
      uri &&
      !uri.startsWith('file://') &&
      !uri.startsWith('content://')
    ) {
      uri = `file://${uri}`;
    }
    return uri;
  }

  getOriginalType(documentInfo, fileName) {
    const name = (fileName || (documentInfo && documentInfo.name) || '').toLowerCase();
    if (/\.pptx$/.test(name)) {
      return 'pptx';
    }
    if (/\.ppt$/.test(name)) {
      return 'ppt';
    }
    return 'pptx';
  }

  buildNetworkUnavailableError(reason, cause) {
    const error = new Error(
      '服务暂时不可用：无法连接后端服务完成PPT转换，请检查网络或稍后重试。',
    );
    error.code = reason || 'network_unavailable';
    if (cause) {
      error.cause = cause;
    }
    return error;
  }

  /**
   * 验证 PPT 文件是否存在且非空
   */
  async validatePPTFile(documentInfo) {
    try {
      const filePath = documentInfo.localPath || (documentInfo.uri || '').replace('file://', '');
      if (!filePath) {
        return false;
      }
      const exists = await RNFS.exists(filePath);
      if (!exists) {
        console.error('NonBlockingPPTProcessor: PPT文件不存在:', filePath);
        return false;
      }
      const stats = await RNFS.stat(filePath);
      if (!stats || stats.size === 0) {
        console.error('NonBlockingPPTProcessor: PPT文件为空');
        return false;
      }
      return true;
    } catch (error) {
      console.error('NonBlockingPPTProcessor: PPT文件验证失败:', error);
      return false;
    }
  }

  /**
   * 构造初始（pending）本地笔记。仅写 realmModels.NoteSchema 白名单字段。
   */
  buildInitialNote(documentInfo) {
    const now = new Date();
    const _id = realmService.createObjectId();
    const originalName = (documentInfo && documentInfo.name) || 'PPT演示文稿.pptx';
    const originalType = this.getOriginalType(documentInfo, originalName);
    const originalUri = (documentInfo && (documentInfo.localPath || documentInfo.uri)) || '';
    const title = originalName.replace(/\.(ppt|pptx)$/i, '') || 'PPT演示文稿';

    const metadata = {
      originalType,
      originalName,
      requiresConversion: true,
      conversionStatus: 'pending',
      lastOpenedPage: 1,
      lastOpenedTime: now.toISOString(),
    };

    return {
      _id,
      id: _id,
      title,
      content: `导入的${originalType}文件: ${originalName}`,
      created_at: now,
      updated_at: now,
      updatedAt: now,
      is_deleted: false,
      is_synced: false,
      type: originalType,
      file_type: originalType,
      file_name: originalName,
      file_uri: originalUri,
      uri: originalUri,
      path: originalUri,
      file_path: originalUri,
      url: originalUri,
      metadata: JSON.stringify(metadata),
    };
  }

  /**
   * 构造最终（completed）本地笔记：PDF 字段指向转换结果。
   */
  buildFinalNote(noteData, converted, serverNoteId) {
    const now = new Date();
    let metadata = {};
    try {
      metadata = JSON.parse((noteData && noteData.metadata) || '{}') || {};
    } catch (e) {
      metadata = {};
    }
    metadata = {
      ...metadata,
      conversionStatus: 'completed',
      convertedTo: 'pdf',
      serverNoteId,
      pdfPath: converted.pdfPath,
      convertedAt: now.toISOString(),
    };

    const finalNote = {
      ...noteData,
      type: 'pdf',
      file_type: 'pdf',
      file_name: converted.pdfFileName,
      file_uri: converted.pdfPath,
      uri: converted.pdfPath,
      path: converted.pdfPath,
      file_path: converted.pdfPath,
      url: converted.pdfPath,
      pdfPath: converted.pdfPath,
      updated_at: now,
      updatedAt: now,
      is_synced: true,
      metadata: JSON.stringify(metadata),
    };

    const task = converted.task || {};
    const totalPages = task.page_count || task.total_pages || task.pdf_total_pages;
    if (typeof totalPages === 'number' && totalPages > 0) {
      finalNote.pdfTotalPages = totalPages;
    }
    return finalNote;
  }

  async getRealmSafe() {
    await realmService.initialize();
    return realmService.getRealm();
  }

  /**
   * 写入（upsert）Note 记录，5s 超时保护。
   */
  async persistNote(realm, noteData) {
    const payload = withPreviewMetadata(noteData);
    let created;
    await new Promise((resolve, reject) => {
      const timeout = setTimeout(() => reject(new Error('数据库写入超时')), 5000);
      try {
        realm.write(() => {
          created = realm.create('Note', payload, 'modified');
        });
        clearTimeout(timeout);
        resolve();
      } catch (error) {
        clearTimeout(timeout);
        reject(error);
      }
    });
    return created ? realmService.realmObjectToPlain(created) : payload;
  }

  async removeNoteQuietly(realm, id) {
    if (!id) {
      return;
    }
    try {
      if (realm && typeof realm.objectForPrimaryKey === 'function' && typeof realm.delete === 'function') {
        const obj = realm.objectForPrimaryKey('Note', id);
        if (obj) {
          realm.write(() => {
            realm.delete(obj);
          });
        }
        return;
      }
      if (realmService && typeof realmService.deleteById === 'function') {
        await realmService.deleteById('Note', id);
      }
    } catch (error) {
      console.warn('NonBlockingPPTProcessor: 回滚本地笔记失败:', error && error.message);
    }
  }

  /**
   * 让出控制权，避免阻塞UI（保留兼容）
   */
  async yieldControl(delay = 16) {
    return new Promise((resolve) => {
      setTimeout(resolve, delay);
    });
  }

  /**
   * 取消当前处理任务
   */
  cancelCurrentTask() {
    if (this.isProcessing && this.currentTask) {
      console.log('NonBlockingPPTProcessor: 取消当前PPT处理任务');
      this.isProcessing = false;
      this.currentTask = null;
    }
  }

  /**
   * 获取当前处理状态
   */
  getCurrentStatus() {
    return {
      isProcessing: this.isProcessing,
      currentTask: this.currentTask,
      processingTime: this.currentTask ? Date.now() - this.currentTask.startTime : 0,
    };
  }
}

// 创建单例实例
const nonBlockingPPTProcessor = new NonBlockingPPTProcessor();

export { NonBlockingPPTProcessor };
export default nonBlockingPPTProcessor;
