/**
 * 文档转换服务
 * 提供PPT/Word转PDF的前后端结合功能
 * 优化版本：避免阻塞主线程
 */

import RNFS from 'react-native-fs';
import { Platform } from 'react-native';
import networkErrorService from '../networkErrorService';
import { API_URL } from '../../config';
import realmService from '../database/realmService';
import { pushNoteSafe } from '../notes/noteUplink';
import documentConversionClient from './documentConversionClient';

// 导入非阻塞文件处理器
import nonBlockingFileProcessor from '../../utils/nonBlockingFileProcessor';

// 添加非阻塞转换支持
class NonBlockingConverter {
  constructor() {
    this.isProcessing = false;
    this.currentTask = null;
    this.progressCallbacks = new Map();
  }

  /**
   * 非阻塞转换入口
   */
  async convertNonBlocking(filePath, options = {}) {
    if (this.isProcessing) {
      throw new Error('已有转换任务正在进行中');
    }

    this.isProcessing = true;
    this.currentTask = { filePath, options, startTime: Date.now() };

    try {
      // 使用非阻塞文件处理器进行预处理
      const preprocessResult = await nonBlockingFileProcessor.uploadFileNonBlocking(filePath, {
        onProgress: options.onProgress,
        signal: options.signal,
        chunkSize: 1024 * 1024, // 1MB块大小
        yieldInterval: 16, // 16ms让出控制权
      });

      // 使用setTimeout确保不阻塞主线程
      return await new Promise((resolve, reject) => {
        setTimeout(async () => {
          try {
            const result = await this.performConversion(filePath, options, preprocessResult);
            resolve(result);
          } catch (error) {
            reject(error);
          } finally {
            this.isProcessing = false;
            this.currentTask = null;
          }
        }, 0);
      });
    } catch (error) {
      this.isProcessing = false;
      this.currentTask = null;
      throw error;
    }
  }

  /**
   * 执行实际转换（在非阻塞上下文中）
   */
  async performConversion(filePath, options, preprocessResult) {
    const { onProgress, method = 'upload', signal } = options;

    // 使用预处理结果
    if (preprocessResult && preprocessResult.success) {
      console.log('NonBlockingConverter: 使用预处理结果:', preprocessResult);

      if (onProgress) {
        onProgress({
          stage: 'preparing',
          progress: 50, // 预处理已完成，从50%开始
          message: '文件预处理完成，准备转换...',
        });
      }

      // 预处理已完成，直接返回成功，跳过chunks处理
      return {
        success: true,
        method,
        preprocessed: true,
        totalChunks: preprocessResult.totalChunks || 0,
        message: '文件预处理完成，准备执行转换',
      };
    } else {
      // 如果没有预处理结果，使用传统方法
      const chunks = await this.splitFileIntoChunks(filePath);

      if (onProgress) {
        onProgress({
          stage: 'preparing',
          progress: 5,
          message: '正在准备文件...',
        });
      }

      // 分块处理，每块之间让出控制权
      for (let i = 0; i < chunks.length; i++) {
        if (signal && signal.aborted) {
          throw new Error('转换已取消');
        }

        // 让出控制权，避免阻塞UI
        await this.yieldControl();

        if (onProgress) {
          const progress = 5 + (i / chunks.length) * 15;
          onProgress({
            stage: 'processing',
            progress: Math.round(progress),
            message: `正在处理第${i + 1}/${chunks.length}块...`,
          });
        }
      }

      // 注意：这里需要调用外部服务的方法，所以返回一个标记
      // 实际的转换将在外部服务中执行
      return {
        success: true,
        method,
        chunks: chunks.length,
        message: '分块处理完成，准备执行转换',
      };
    }
  }

  /**
   * 将文件分割成块（虚拟分块，用于进度控制）
   */
  async splitFileIntoChunks(filePath) {
    try {
      const stats = await RNFS.stat(filePath);
      const fileSize = stats.size;
      const chunkSize = Math.max(1024 * 1024, Math.floor(fileSize / 10)); // 1MB或文件大小的1/10
      const chunks = [];

      for (let offset = 0; offset < fileSize; offset += chunkSize) {
        chunks.push({
          offset,
          size: Math.min(chunkSize, fileSize - offset),
        });
      }

      return chunks;
    } catch (error) {
      console.error('文件分块失败，无法继续处理:', error);
      throw error;
    }
  }

  /**
   * 让出控制权，避免阻塞主线程
   */
  async yieldControl() {
    return new Promise(resolve => {
      // 使用多种方式让出控制权
      if (typeof requestIdleCallback !== 'undefined') {
        requestIdleCallback(resolve, { timeout: 10 });
      } else if (typeof requestAnimationFrame !== 'undefined') {
        requestAnimationFrame(resolve);
      } else {
        setTimeout(resolve, 0);
      }
    });
  }

  /**
   * 获取当前任务状态
   */
  getCurrentTaskStatus() {
    if (!this.currentTask) {return null;}

    const elapsed = Date.now() - this.currentTask.startTime;
    return {
      isProcessing: this.isProcessing,
      filePath: this.currentTask.filePath,
      elapsed,
      options: this.currentTask.options,
    };
  }

  /**
   * 取消当前任务
   */
  cancelCurrentTask() {
    if (this.currentTask && this.currentTask.options.signal) {
      this.currentTask.options.signal.abort();
    }
    this.isProcessing = false;
    this.currentTask = null;
  }
}

class DocumentConversionService {
  constructor() {
    // 后端API地址配置
    this.baseURL = this.getBaseURL();
    this.timeout = 120000; // 120秒超时（增加以支持大文件）

    // WebSocket支持
    this.wsBaseURL = this.getWebSocketURL();
    this.activeConnections = new Map(); // 存储活跃的WebSocket连接

    // 非阻塞转换器
    this.nonBlockingConverter = new NonBlockingConverter();

    console.log('DocumentConversionService: 初始化完成');
    console.log('DocumentConversionService: API地址:', this.baseURL);
    console.log('DocumentConversionService: WebSocket地址:', this.wsBaseURL);
    console.log('DocumentConversionService: 超时设置:', this.timeout + 'ms');
  }

  /**
   * 获取WebSocket地址
   */
  getWebSocketURL() {
    const baseURL = this.getBaseURL();
    return baseURL.replace('http://', 'ws://').replace('https://', 'wss://');
  }

  /**
   * 获取后端API地址
   * 使用配置文件中的统一API_URL，确保所有服务使用相同的网络配置
   */
  getBaseURL() {
    // 从配置文件获取基础URL，添加文档转换API路径
    const baseURL = `${API_URL}/api/v1/document-converter`;

    console.log('DocumentConversionService: 使用配置的API地址:', baseURL);
    console.log('DocumentConversionService: 平台:', Platform.OS);

    return baseURL;
  }

  /**
   * 检查后端服务状态
   */
  async checkServiceHealth() {
    try {
      console.log('DocumentConversionService: 检查服务健康状态...');

      const response = await fetch(`${this.baseURL}/health/`, {
        method: 'GET',
        timeout: 5000,
        headers: {
          'Content-Type': 'application/json',
        },
      });

      if (!response.ok) {
        throw new Error(`服务不可用: ${response.status}`);
      }

      const result = await response.json();
      console.log('DocumentConversionService: 服务状态正常:', result);

      return {
        success: true,
        status: result.status,
        supportedFormats: result.supported_formats,
        timestamp: result.timestamp,
      };

    } catch (error) {
      console.error('DocumentConversionService: 服务健康检查失败:', error);
      return {
        success: false,
        error: error.message,
        message: '后端转换服务不可用',
      };
    }
  }

  /**
   * 转换文档为PDF（非阻塞版本）
   * @param {string} filePath - 文件路径
   * @param {Object} options - 转换选项
   * @returns {Promise<Object>} 转换结果
   */
  async convertToPDF(filePath, options = {}) {
    const { useNonBlocking = true, ...otherOptions } = options;

    // 优先使用非阻塞转换
    if (useNonBlocking) {
      return this.convertToPDFNonBlocking(filePath, otherOptions);
    }

    // 回退到传统方法
    return this.convertToPDFTraditional(filePath, otherOptions);
  }

  /**
   * 非阻塞转换方法
   */
  async convertToPDFNonBlocking(filePath, options = {}) {
    try {
      console.log('DocumentConversionService: 使用非阻塞方式转换文档:', filePath);

      const {
        onProgress = null,
        signal = null,
        noteId = null,
      } = options;

      await this._assertConvertibleFile(filePath);

      const fileName = filePath.split('/').pop();
      const fileExtension = fileName.split('.').pop().toLowerCase();

      if (onProgress) {
        onProgress({
          stage: 'preparing',
          progress: 10,
          message: '正在准备文件...',
        });
      }

      const result = await this.convertViaUpload(
        filePath,
        fileName,
        fileExtension,
        onProgress,
        signal,
        noteId,
      );

      return {
        success: true,
        pdfPath: result.pdfPath,
        pdfFileName: result.pdfFileName,
        attachmentId: result.attachmentId,
        task: result.task,
        originalFile: filePath,
      };
    } catch (error) {
      console.error('DocumentConversionService: 非阻塞转换失败:', error);
      throw error;
    }
  }

  /**
   * 传统转换方法（保持向后兼容）
   * 已与 convertToPDFNonBlocking 共用同一条真实后端链路（202 异步任务 + 轮询 + 下载）。
   */
  async convertToPDFTraditional(filePath, options = {}) {
    try {
      console.log('DocumentConversionService: 开始转换文档:', filePath);
      const result = await this.convertToPDFNonBlocking(filePath, options);
      return result;
    } catch (error) {
      // 使用统一的网络错误处理器
      networkErrorService.handleDocumentConversionError(error, {
        context: '文档转换',
        onRetry: () => {
          // 可以在这里实现重试逻辑
          console.log('用户选择重试文档转换');
        },
      });

      throw error;
    }
  }

  /**
   * 校验文件存在且格式可转换，返回文件基本信息。
   */
  async _assertConvertibleFile(filePath) {
    const fileExists = await RNFS.exists(filePath);
    if (!fileExists) {
      throw new Error(`文件不存在: ${filePath}`);
    }

    const fileStats = await RNFS.stat(filePath);
    const fileName = filePath.split('/').pop();
    const fileExtension = fileName.split('.').pop().toLowerCase();

    console.log('DocumentConversionService: 文件信息:', {
      fileName,
      fileExtension,
      size: fileStats.size,
    });

    const supportedFormats = ['ppt', 'pptx', 'doc', 'docx'];
    if (!supportedFormats.includes(fileExtension)) {
      throw new Error(`不支持的文件格式: ${fileExtension}`);
    }

    return { fileName, fileExtension, fileStats };
  }

  /**
   * 解析文件对应的本地笔记 id：显式传入优先；否则从 Realm 按
   * file_uri / file_path / pdfPath 反查（同时匹配带或不带 file:// 前缀的写法）。
   */
  async _resolveLocalNoteId(filePath, explicitNoteId) {
    if (explicitNoteId !== undefined && explicitNoteId !== null && String(explicitNoteId) !== '') {
      return String(explicitNoteId);
    }

    const bare = filePath.startsWith('file://') ? filePath.replace('file://', '') : filePath;
    const prefixed = bare.startsWith('/') ? `file://${bare}` : bare;

    try {
      const realm = await realmService.getRealm();
      const note = realm
        .objects('Note')
        .filtered(
          'file_uri == $0 OR file_path == $0 OR pdfPath == $0 OR file_uri == $1 OR file_path == $1 OR pdfPath == $1',
          prefixed,
          bare,
        )[0];
      return note ? String(note._id || note.id) : null;
    } catch (error) {
      console.warn('DocumentConversionService: 反查本地笔记失败:', error);
      return null;
    }
  }

  /**
   * 确保服务端存在该笔记，返回服务端 note_id（UUID）。
   * 转换接口要求 note_id 指向服务端已存在的 Note，因此先上行。
   * 离线或上行失败都抛出明确错误——文档转换本身就需要联网，不允许静默伪造成功。
   */
  async _ensureServerNote(localNoteId) {
    if (!localNoteId) {
      throw new Error('缺少 noteId：无法确定该文件对应的笔记，请先保存并同步笔记后再转换');
    }

    const realm = await realmService.getRealm();
    const note = realm.objectForPrimaryKey
      ? realm.objectForPrimaryKey('Note', localNoteId)
      : null;
    if (!note) {
      throw new Error('缺少 noteId：未在本地找到对应的笔记，请先保存并同步后再转换');
    }

    const pushResult = await pushNoteSafe(note, realm);
    if (pushResult && pushResult.pushed && pushResult.serverId) {
      return pushResult.serverId;
    }
    if (pushResult && pushResult.reason === 'offline') {
      throw new Error('文档转换需要联网：当前处于离线状态，请连接网络后重试');
    }
    throw new Error('笔记同步到服务器失败，无法进行文档转换，请检查网络后重试');
  }

  /**
   * 非阻塞转换主方法的旧名称（向后兼容）
   */
  async convertDocumentNonBlocking(filePath, options = {}) {
    return this.convertToPDFNonBlocking(filePath, options);
  }

  /**
   * 通过WebSocket方式转换（实时进度）
   */
  async convertViaWebSocket(filePath, fileName, fileExtension, onProgress) {
    return new Promise((resolve, reject) => {
      try {
        console.log('DocumentConversionService: 使用WebSocket方式转换');

        // 生成转换ID
        const conversionId = Date.now().toString();

        // 创建WebSocket连接
        const wsUrl = `${this.wsBaseURL}/ws/conversion/${conversionId}/`;
        const ws = new WebSocket(wsUrl);

        // 存储连接
        this.activeConnections.set(conversionId, ws);

        // 设置超时
        const timeoutId = setTimeout(() => {
          ws.close();
          this.activeConnections.delete(conversionId);
          reject(new Error('WebSocket连接超时'));
        }, this.timeout);

        ws.onopen = () => {
          console.log('DocumentConversionService: WebSocket连接已建立');

          // 发送转换请求
          ws.send(JSON.stringify({
            type: 'start_conversion',
            file_path: filePath,
            file_type: fileExtension,
            file_name: fileName,
          }));
        };

        ws.onmessage = (event) => {
          try {
            const data = JSON.parse(event.data);

            switch (data.type) {
              case 'progress_update':
                if (onProgress) {
                  onProgress({
                    stage: data.stage,
                    progress: data.progress,
                    message: data.message,
                  });
                }
                break;

              case 'conversion_complete':
                clearTimeout(timeoutId);
                ws.close();
                this.activeConnections.delete(conversionId);

                if (data.success) {
                  resolve({
                    success: true,
                    pdf_base64: data.pdf_base64,
                    file_info: data.file_info,
                  });
                } else {
                  reject(new Error(data.error || '转换失败'));
                }
                break;

              case 'error':
                clearTimeout(timeoutId);
                ws.close();
                this.activeConnections.delete(conversionId);
                reject(new Error(data.message));
                break;
            }
          } catch (e) {
            console.error('DocumentConversionService: WebSocket消息解析失败:', e);
          }
        };

        ws.onerror = (error) => {
          console.error('DocumentConversionService: WebSocket错误:', error);
          clearTimeout(timeoutId);
          this.activeConnections.delete(conversionId);
          reject(new Error('WebSocket连接错误'));
        };

        ws.onclose = () => {
          console.log('DocumentConversionService: WebSocket连接已关闭');
          clearTimeout(timeoutId);
          this.activeConnections.delete(conversionId);
        };

      } catch (error) {
        console.error('DocumentConversionService: WebSocket转换失败:', error);
        reject(error);
      }
    });
  }

  /**
   * 通过文件上传方式转换（真实后端链路：202 异步任务 + 轮询 + 下载）
   *
   * 名称保留以兼容旧的调用入口；实际等价于 convertToPDFNonBlocking 的内部链路。
   * 签名新增可选 noteId（第 6 个参数）：转换接口要求 note_id 指向服务端已存在的笔记。
   */
  async convertViaUpload(filePath, fileName, fileExtension, onProgress, signal, noteId = null) {
    console.log('DocumentConversionService: 使用文件上传方式转换');

    const localNoteId = await this._resolveLocalNoteId(filePath, noteId);
    const serverNoteId = await this._ensureServerNote(localNoteId);

    // Android 需要 file:// 前缀
    let uploadUri = filePath;
    if (Platform.OS === 'android') {
      if (!uploadUri.startsWith('file://') && !uploadUri.startsWith('content://')) {
        uploadUri = `file://${uploadUri}`;
      }
    }

    console.log('DocumentConversionService: 上传文档:', {
      uploadUri,
      fileName,
      fileExtension,
      serverNoteId,
    });

    return documentConversionClient.convertDocumentToPdf({
      uploadUri,
      fileName,
      mimeType: this.getMimeType(fileExtension),
      serverNoteId,
      onProgress,
      signal,
    });
  }

  /**
   * 获取文件统计信息
   */
  async getFileStats(filePath) {
    try {
      const stats = await RNFS.stat(filePath);
      return {
        size: stats.size,
        isFile: stats.isFile(),
        modificationTime: stats.mtime,
      };
    } catch (error) {
      console.warn('获取文件统计信息失败:', error);
      return { size: 0, isFile: true };
    }
  }

  /**
   * @deprecated 后端不存在 /convert-base64/ 路径，这里改为复用统一真实链路（上传 + 轮询 + 下载）。
   */
  async convertViaBase64(filePath, fileName, fileExtension, onProgress, signal, noteId = null) {
    console.warn('DocumentConversionService: convertViaBase64 已废弃，改走上传转换链路');
    return this.convertViaUpload(filePath, fileName, fileExtension, onProgress, signal, noteId);
  }

  /**
   * 获取MIME类型
   */
  getMimeType(extension) {
    const mimeTypes = {
      'ppt': 'application/vnd.ms-powerpoint',
      'pptx': 'application/vnd.openxmlformats-presentationml.presentation',
      'doc': 'application/msword',
      'docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    };
    return mimeTypes[extension] || 'application/octet-stream';
  }

  /**
   * 保存PDF到本地
   */
  async savePDFToLocal(pdfBase64, originalFileName) {
    try {
      const fileName = originalFileName.replace(/\.(ppt|pptx|doc|docx)$/i, '.pdf');
      const outputPath = `${RNFS.DocumentDirectoryPath}/${fileName}`;

      await RNFS.writeFile(outputPath, pdfBase64, 'base64');

      console.log('DocumentConversionService: PDF已保存到:', outputPath);
      return outputPath;

    } catch (error) {
      console.error('DocumentConversionService: 保存PDF失败:', error);
      throw error;
    }
  }

  /**
   * 获取支持的文件格式
   */
  getSupportedFormats() {
    return ['ppt', 'pptx', 'doc', 'docx'];
  }

  /**
   * 检查文件是否支持转换
   */
  isFileSupported(fileName) {
    const extension = fileName.split('.').pop().toLowerCase();
    return this.getSupportedFormats().includes(extension);
  }
}

// 创建单例实例
const documentConversionService = new DocumentConversionService();

export default documentConversionService;
