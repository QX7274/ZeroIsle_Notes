/**
 * 笔记API服务
 */
import instance from './apiClient';
import { API_ENDPOINTS } from '../../constants/api';
import realmService from '../database/realmService';
import {
  getNotesFromOfflineStorage,
  getNoteSummariesFromOfflineStorage,
  resolveLocalOwnerId,
} from '../offline/getNotes';
import networkErrorService from '../networkErrorService';
import { getNoteServerId } from '../../utils/noteMetadata';
import { networkService } from '../network/networkService';
import { pushNoteSafe, deleteNoteOnServer, toServerNoteId } from '../notes/noteUplink';
import RNFS from 'react-native-fs';
import RNBlobUtil from 'react-native-blob-util';
import { API_URL } from '../../config';
import { generateNoteDataHash } from '../data/noteDataHash';
import { deviceIdentityService } from '../app/deviceIdentityService';
import { withPreviewMetadata } from '../../models/utils/notePreview';
import { upsertNoteIndexSafe, removeNoteIndexSafe } from '../search/noteIndexService';

// Helpers for metadata computation
const normalizeFilePath = (uri) => {
  if (!uri) {return null;}
  return uri.startsWith('file://') ? uri.replace('file://', '') : uri;
};

const base64SizeInBytes = (b64) => {
  if (!b64) {return null;}
  const len = b64.length;
  const padding = (b64.endsWith('==') ? 2 : (b64.endsWith('=') ? 1 : 0));
  return Math.floor(len * 3 / 4) - padding;
};

const estimatePdfPageCount = (text) => {
  if (!text || typeof text !== 'string') {return null;}
  // Count '/Type /Page' occurrences but ignore '/Pages'
  const matches = text.match(/\/Type\s*\/Page(?!s)/g);
  return matches ? matches.length : null;
};

const readPdfText = async (uri) => {
  // Try RNFS first (file paths), then BlobUtil for content:// on Android
  try {
    const path = normalizeFilePath(uri);
    if (path) {
      return await RNFS.readFile(path, 'ascii');
    }
  } catch (_) {}
  try {
    return await RNBlobUtil.fs.readFile(uri, 'ascii');
  } catch (_) {
    return null;
  }
};

const getFileSizeBytes = async (uri) => {
  // Prefer RNFS.stat for file paths
  try {
    const path = normalizeFilePath(uri);
    if (path) {
      const stat = await RNFS.stat(path);
      if (stat && stat.size != null) {return Number(stat.size);}
    }
  } catch (_) {}
  // Fallback: read as base64 and compute length (works with content:// on Android)
  try {
    const b64 = await RNBlobUtil.fs.readFile(uri, 'base64');
    return base64SizeInBytes(b64);
  } catch (_) {
    return null;
  }
};

const NOTE_REALM_FIELDS = [
  '_id', 'id', 'title', 'content', 'created_at', 'updated_at', 'updatedAt',
  'deviceId', 'clientOpId', 'is_deleted', 'is_synced', 'syncStatus', 'deleted_at',
  'user_id', 'category_id', 'tags', 'color', 'is_pinned', 'is_archived', 'is_locked',
  'password', 'metadata', 'dataHash', 'type', 'noteType', 'file_type', 'file_name', 'file_uri',
  'uri', 'path', 'file_path', 'url', 'canvasStyle', 'scale', 'translateX', 'translateY',
  'paths', 'images', 'strokeData', 'viewport', 'noteStyle', 'pageStyle', 'currentPage',
  'totalPages', 'pages', 'pdfPath', 'pdfCurrentPage', 'pdfTotalPages', 'pdfScale',
  'pdfAnnotations', 'pdfScrollPosition', 'pdfBookmarks',
];

const toPlainRecord = (record) => {
  if (!record) {return record;}
  if (typeof record.toJSON === 'function') {
    return record.toJSON();
  }
  return { ...record };
};

const normalizeNoteId = (note, fallbackId = null) => {
  const id = note?._id || note?.id || fallbackId;
  return id == null ? null : String(id);
};

const toRealmNotePayload = (note, noteId, overrides = {}) => {
  const source = { ...toPlainRecord(note), ...overrides };
  const id = normalizeNoteId(source, noteId);
  if (!id) {
    throw new Error('无效的笔记ID');
  }

  const now = new Date();
  const payload = {
    ...Object.fromEntries(NOTE_REALM_FIELDS
      .filter(field => source[field] !== undefined)
      .map(field => [field, source[field]])),
    _id: id,
    id,
    title: String(source.title || ''),
    content: String(source.content || ''),
    created_at: source.created_at ? new Date(source.created_at) : now,
    updated_at: now,
    updatedAt: now,
    tags: Array.isArray(source.tags) ? source.tags.map(String) : [],
    is_deleted: Boolean(source.is_deleted),
    is_synced: Boolean(source.is_synced),
    syncStatus: source.syncStatus || 'pending',
  };

  if (payload.metadata && typeof payload.metadata !== 'string') {
    payload.metadata = JSON.stringify(payload.metadata);
  }

  return payload;
};

/**
 * 解析笔记 owner：显式 user_id 优先；缺失/为空串时回退到与读取侧同一个
 * resolveLocalOwnerId（authStorage + DEV 兜底），避免读写两套口径漂移。
 *
 * 解析失败返回 null 且不抛错：调用方据此保持「无主」本地保存，
 * 绝不因 owner 解析失败阻断保存，也不写入错误的 owner。
 *
 * @param {string} [explicitUserId]
 * @returns {Promise<string|null>}
 */
const resolveNoteOwnerId = async (explicitUserId) => {
  if (explicitUserId !== undefined && explicitUserId !== null && String(explicitUserId) !== '') {
    return String(explicitUserId);
  }
  try {
    return await resolveLocalOwnerId();
  } catch (error) {
    console.warn('解析本地笔记 owner 失败，本次写入保持无主:', error);
    return null;
  }
};

const createNoteMutationMetadata = async (note) => ({
  deviceId: note?.deviceId || await deviceIdentityService.getDeviceId(),
  clientOpId: note?.clientOpId || `note_${realmService.createObjectId()}`,
});

const enqueueNoteMutation = async (realm, note, operation, metadata) => {
  const plainNote = toPlainRecord(note);
  const noteId = normalizeNoteId(plainNote);
  if (!noteId) {
    throw new Error('无法为缺少ID的笔记创建同步队列项');
  }

  const now = new Date();
  const queueId = `offline_note_${noteId}_${metadata.clientOpId}`;
  realm.write(() => {
    realm.create('OfflineQueue', {
      _id: queueId,
      entity_id: noteId,
      entity_type: 'Note',
      operation,
      data: JSON.stringify({
        ...plainNote,
        _id: noteId,
        id: noteId,
        deviceId: metadata.deviceId,
        clientOpId: metadata.clientOpId,
      }),
      status: 'pending',
      retry_count: 0,
      created_at: now,
      updated_at: now,
      updatedAt: now,
      deviceId: metadata.deviceId,
      device_id: metadata.deviceId,
      clientOpId: metadata.clientOpId,
      user_id: plainNote.user_id || null,
      priority: 0,
    }, 'modified');
  });

  return queueId;
};

const getNoteFromRealm = async (realm, noteId) => {
  if (!noteId) {
    throw new Error('无效的笔记ID');
  }
  const note = realm.objectForPrimaryKey('Note', String(noteId));
  if (!note) {
    throw new Error('未找到笔记');
  }
  return note;
};

const getBackupMetadata = (backup) => {
  try {
    return backup?.metadata ? JSON.parse(backup.metadata) : {};
  } catch (_) {
    return {};
  }
};

const getNoteBackups = (realm, noteId) => {
  const backups = realm.objects('NoteBackup')
    .filtered('note_id == $0', String(noteId));
  return Array.from(backups).sort((left, right) => {
    const leftTime = new Date(left.created_at || 0).getTime();
    const rightTime = new Date(right.created_at || 0).getTime();
    if (rightTime !== leftTime) {
      return rightTime - leftTime;
    }

    // Autosaves can share the same millisecond on fast devices; use the
    // persisted version number to keep history newest-first deterministically.
    const leftVersion = Number(getBackupMetadata(left).versionNumber || 0);
    const rightVersion = Number(getBackupMetadata(right).versionNumber || 0);
    return rightVersion - leftVersion;
  });
};

const createNoteBackup = (realm, note, { backupType = 'auto', description = '' } = {}) => {
  const noteId = normalizeNoteId(note);
  const previousBackups = getNoteBackups(realm, noteId);
  const versionNumber = previousBackups.length + 1;
  const now = new Date();
  const snapshot = toPlainRecord(note);
  const backup = {
    _id: String(realmService.createObjectId()),
    note_id: noteId,
    backup_data: JSON.stringify(snapshot),
    backup_type: backupType,
    created_at: now,
    lastBackupAt: now,
    size: JSON.stringify(snapshot).length,
    user_id: snapshot.user_id || null,
    metadata: JSON.stringify({ versionNumber, description }),
  };
  return realm.create('NoteBackup', backup, 'modified');
};

const backupToVersion = (backup, fallbackVersionNumber) => {
  let snapshot = {};
  try {
    snapshot = JSON.parse(backup.backup_data || '{}');
  } catch (_) {
    throw new Error('历史版本数据损坏');
  }
  const metadata = getBackupMetadata(backup);
  const noteId = normalizeNoteId(snapshot, backup.note_id);
  return {
    ...snapshot,
    id: noteId,
    _id: noteId,
    version_id: backup._id,
    versionId: backup._id,
    version_number: Number(metadata.versionNumber || fallbackVersionNumber),
    description: metadata.description || '',
    is_auto_save: backup.backup_type === 'auto',
    created_at: backup.created_at,
    updated_at: backup.lastBackupAt || backup.created_at,
  };
};

const findBackupByVersionId = (backups, versionId) => {
  const exact = backups.find(backup => String(backup._id) === String(versionId));
  if (exact) {return exact;}
  const requestedNumber = Number(versionId);
  if (Number.isFinite(requestedNumber)) {
    return backups.find((backup, index) => {
      const metadata = getBackupMetadata(backup);
      return Number(metadata.versionNumber || (backups.length - index)) === requestedNumber;
    });
  }
  return null;
};

const getFormPart = (formData, names) => {
  const parts = Array.isArray(formData?._parts) ? formData._parts : [];
  const match = parts.find(part => Array.isArray(part) && names.includes(part[0]));
  return match ? match[1] : null;
};

const normalizeAttachmentResponse = (response) => {
  const attachment = response?.data && typeof response.data === 'object' && !response.file
    ? response.data
    : response;
  const url = attachment?.url || attachment?.file_url || attachment?.file || attachment?.uri;
  if (!url) {
    throw new Error('上传成功但服务端未返回图片地址');
  }
  return { success: true, url, attachment };
};

// 使用导入的离线存储服务

/**
 * 获取所有笔记
 * @param {object} params - 查询参数
 * @returns {Promise} - 笔记列表
 */
const getAllNotes = async (params = {}) => {
  try {
    console.log('开始获取所有笔记...');

    const notes = await getNotesFromOfflineStorage();
    if (notes?.data && notes.data.length > 0) {
      return notes;
    }

    const { store } = require('../../store');
    const state = store.getState();
    const reduxNotes = state?.notes?.entities ? Object.values(state.notes.entities) : [];

    if (reduxNotes.length > 0) {
      return {
        success: true,
        data: reduxNotes,
        message: '从本地状态获取笔记成功',
      };
    }

    return {
      success: true,
      data: [],
      message: '首次使用或尚未创建笔记',
      isFirstUse: true,
    };
  } catch (error) {
    console.error('获取笔记列表失败:', error);
    throw error;
  }
};

/**
 * 获取当前用户笔记的轻量 summary 列表（里程碑 5.1：列表字段裁剪的显式入口）
 *
 * 这是可选入口：getAllNotes() 的行为与返回结构完全不变。
 *
 * 接线说明：summary 不含正文，但已通过写入侧打标补齐列表预览所需字段
 * （previewText / hasContent / contentLength / hasPages / hasStrokeData，
 * 见 src/models/utils/notePreview.js 与 toNoteSummary），列表页据此即可渲染
 * 预览文字与徽标，无需再读 content/pages/strokeData。
 * 注意：HomeScreen 当前仍直接读取 item.content
 * （src/screens/common/HomeScreen.js:1848-1886 的 renderContentPreview / renderCover），
 * 切换到 summary 属于 UI 侧改动，需要单独排期，本入口不静默改动 UI 契约。
 *
 * @param {Object} [options]
 * @param {number} [options.skip] 跳过条数
 * @param {number} [options.limit] 单页条数
 * @returns {Promise<Object>} { success, data: Array, isOffline }
 */
const getAllNotesSummaries = async ({ skip, limit } = {}) => {
  try {
    const summaries = await getNoteSummariesFromOfflineStorage({ skip, limit });
    return {
      success: true,
      data: Array.isArray(summaries) ? summaries : [],
      isOffline: true,
    };
  } catch (error) {
    console.error('获取笔记摘要列表失败:', error);
    throw error;
  }
};

// ===== 文档转换（Word/PPT → PDF）辅助 =====
// 后端 convert 为异步任务：POST 返回 202 + task_id/status_url，需轮询 status 拿到 pdf_url。
const CONVERT_POLL_INTERVAL_MS = 1500;
const CONVERT_POLL_MAX_ATTEMPTS = 60; // ≈90s 上限

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// 转换/状态/下载接口都要求鉴权，这里尽力取到 Bearer token（取不到则不阻断，交由后端返回 401）
const getAuthHeaders = async () => {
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

const resolveAbsoluteUrl = (maybeRelative) => {
  if (!maybeRelative) {
    return maybeRelative;
  }
  if (/^https?:\/\//i.test(maybeRelative)) {
    return maybeRelative;
  }
  return `${API_URL}${maybeRelative.startsWith('/') ? '' : '/'}${maybeRelative}`;
};

const isNetworkFailure = (error) => {
  const message = (error && error.message) || '';
  return message.includes('Network request failed') || message.includes('Failed to fetch');
};

const buildNetworkFailureError = () => {
  return new Error(
    '无法连接到后端服务，请检查：\n\n' +
      `1. 后端是否运行在: ${API_URL}\n` +
      '2. 手机/平板是否与电脑在同一网络\n' +
      '3. 防火墙是否阻止了连接\n' +
      '4. 文件是否可以正常访问',
  );
};

// 轮询转换任务，直到 completed（返回任务对象）或 failed/超时（抛错）
const pollConversionTask = async (taskId, statusUrl, authHeaders) => {
  const url =
    resolveAbsoluteUrl(statusUrl) ||
    `${API_URL}/api/v1/document-converter/status/${taskId}/`;

  for (let attempt = 0; attempt < CONVERT_POLL_MAX_ATTEMPTS; attempt += 1) {
    const response = await fetch(url, { method: 'GET', headers: authHeaders });
    if (!response.ok) {
      let errorText = '';
      try {
        errorText = await response.text();
      } catch (e) {
        errorText = '无法读取错误信息';
      }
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

    if (status === 'completed') {
      return task;
    }
    if (status === 'failed') {
      throw new Error(
        task.error_message || task.error || '文档转换任务失败',
      );
    }

    if (attempt < CONVERT_POLL_MAX_ATTEMPTS - 1) {
      await sleep(CONVERT_POLL_INTERVAL_MS);
    }
  }

  throw new Error(`文档转换超时（已轮询 ${CONVERT_POLL_MAX_ATTEMPTS} 次仍未完成）`);
};

// 上传文件到后端转换服务（带 note_id），轮询任务，下载 PDF 到本地。
const convertDocumentToPdf = async ({ uploadUri, fileName, mimeType, serverNoteId }) => {
  const authHeaders = await getAuthHeaders();

  const uploadFormData = new FormData();
  uploadFormData.append('file', { uri: uploadUri, type: mimeType, name: fileName });
  // 后端要求 note_id 指向服务端已存在的 Note（Note.objects.get(id=note_id, user=request.user)）
  if (serverNoteId) {
    uploadFormData.append('note_id', serverNoteId);
  }

  const response = await fetch(`${API_URL}/api/v1/document-converter/convert/`, {
    method: 'POST',
    headers: authHeaders,
    // 不要手动设置 Content-Type，交给 fetch 生成 multipart boundary
    body: uploadFormData,
  });

  if (!response.ok) {
    let errorText = '';
    try {
      errorText = await response.text();
    } catch (e) {
      errorText = '无法读取错误信息';
    }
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

  const task = await pollConversionTask(taskId, accepted.status_url, authHeaders);

  if (!task.pdf_url) {
    throw new Error(
      '转换任务已完成但响应缺少 pdf_url，无法下载结果（见 docs/API契约缺陷池.md）',
    );
  }

  const pdfFileName = fileName.replace(/\.(docx?|pptx?)$/i, '.pdf');
  const pdfPath = `${RNFS.DocumentDirectoryPath}/${pdfFileName}`;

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
  if (
    !downloadResult ||
    (downloadResult.statusCode && downloadResult.statusCode >= 400)
  ) {
    throw new Error(
      `下载转换后的PDF失败 (statusCode=${downloadResult && downloadResult.statusCode})`,
    );
  }

  return { pdfPath, pdfFileName, task };
};

/**
 * 导入笔记
 * @param {FormData} formData - 包含文件的表单数据
 * @returns {Promise} - 导入结果
 */
const importNote = async (formData) => {
  try {
    console.log('开始导入笔记，FormData:', formData);

    // 直接从FormData中提取文件和类型信息
    let fileType = 'generic';
    let fileObj = null;
    let fileName = '';

    // 直接从FormData的_parts属性获取文件对象
    if (formData._parts && Array.isArray(formData._parts)) {
      console.log('直接从FormData._parts获取数据');

      // 遍历FormData中的所有部分
      for (const part of formData._parts) {
        if (Array.isArray(part) && part.length === 2) {
          const [key, value] = part;
          console.log(`处理FormData部分: key=${key}, value=`, value);

          if (key === 'type' && typeof value === 'string') {
            fileType = value;
            console.log(`设置文件类型: ${fileType}`);
          } else if (key === 'file') {
            fileObj = value;
            console.log('找到文件对象:', fileObj);

            if (typeof fileObj === 'object' && fileObj !== null) {
              fileName = fileObj.name || `导入的${fileType}文件_${new Date().toISOString()}`;
              console.log(`设置文件名: ${fileName}`);
            }
          }
        }
      }
    }

    // 检查文件是否存在
    if (!fileObj) {
      console.error('未找到文件对象:', formData);
      throw new Error('未提供文件或无法识别文件格式');
    }

    console.log('文件信息:', { fileType, fileName, fileObj });

    // 提取文件名和URI
    const title = fileName.split('.')[0]; // 使用文件名作为标题
    const originalFileName = fileName; // 保存原始文件名（用于样式显示）
    let fileUri = '';

    // 尝试多种方式获取文件URI
    if (typeof fileObj === 'object' && fileObj !== null) {
      if (fileObj.uri) {
        fileUri = fileObj.uri;
      } else if (fileObj.fileCopyUri) {
        fileUri = fileObj.fileCopyUri;
      } else if (fileObj.path) {
        fileUri = fileObj.path;
      }
    }

    console.log('提取的文件URI:', fileUri);

    // 如果仍然没有找到URI，尝试获取更多信息
    if (!fileUri) {
      console.warn('文件URI不存在，尝试获取更多信息');

      // 检查fileObj是否有其他可用信息
      if (typeof fileObj === 'object' && fileObj !== null) {
        console.log('文件对象详情:', JSON.stringify(fileObj, null, 2));

        // 尝试从其他属性获取URI
        if (fileObj.originalPath) {
          fileUri = fileObj.originalPath;
          console.log('使用originalPath作为URI:', fileUri);
        } else if (fileObj.path) {
          fileUri = fileObj.path;
          console.log('使用path作为URI:', fileUri);
        } else if (fileObj.url) {
          fileUri = fileObj.url;
          console.log('使用url作为URI:', fileUri);
        }
      }

      if (!fileUri) {
        console.error('无法获取有效的文件URI，禁止创建临时URI');
        throw new Error('无法获取有效的文件URI');
      }
    }

    // 声明转换相关的变量（确保在整个函数作用域内可用）
    let isConvertedDocument = false;
    let originalFileTypeForWord = null;
    let originalFileNameForWord = null;
    let originalFileTypeForPPT = null;
    let originalFileNameForPPT = null;

    // 永久本地 ID（PDF/普通文件在此后创建；Word/PPT 需提前落库上行，见下）
    let noteId;
    // 服务端笔记 UUID：转换接口要求 note_id 指向服务端已存在的笔记
    let serverNoteId = null;

    // ✅ Word/PPT：先落库并上行到服务端，取得 server_id 作为转换接口的 note_id
    if (
      fileType === 'word' || fileType === 'doc' || fileType === 'docx' ||
      fileType === 'ppt' || fileType === 'pptx'
    ) {
      try {
        const realm = await realmService.getRealm();
        const existingNote = realm
          .objects('Note')
          .filtered('pdfPath == $0 OR file_uri == $0 OR file_path == $0', fileUri)[0];

        if (existingNote) {
          noteId = existingNote._id;
          if (existingNote.is_deleted) {
            realm.write(() => {
              existingNote.is_deleted = false;
              existingNote.deleted_at = null;
              existingNote.updated_at = new Date();
            });
          }
        } else {
          noteId = realmService.createObjectId();
          realm.write(() => {
            realm.create('Note', withPreviewMetadata({
              _id: noteId,
              title: formData.title || fileName || '未命名文件',
              type: fileType,
              file_type: fileType,
              file_uri: fileUri,
              file_path: fileUri,
              file_name: fileName,
              pdfPath: null,
              created_at: new Date(),
              updated_at: new Date(),
            }), 'modified');
          });
        }

        const noteForUpload =
          (realm.objectForPrimaryKey && realm.objectForPrimaryKey('Note', noteId)) ||
          { _id: noteId, title: formData.title || fileName || '未命名文件', content: '' };
        const pushResult = await pushNoteSafe(noteForUpload, realm);
        serverNoteId = (pushResult && pushResult.serverId) || toServerNoteId(noteId);
        console.log(
          '[notesApi] 文档转换前已落库并上行 -> 本地ID:', noteId,
          '服务端ID:', serverNoteId,
          '上行结果:', pushResult && (pushResult.pushed ? 'pushed' : pushResult.reason),
        );
      } catch (prepError) {
        console.error('❌ [notesApi] 文档转换前落库/上行失败:', prepError);
        throw prepError;
      }
    }

    // ✅ 处理Word文档：上传到后端转换为PDF（异步任务：202 + 轮询 + 下载）
    if (fileType === 'word' || fileType === 'doc' || fileType === 'docx') {
      console.log('📄 检测到Word文档，上传到后端转换为PDF...');

      try {
        const { Platform } = require('react-native');

        // 确保Android平台使用正确的文件URI格式
        let uploadUri = fileUri;
        if (Platform.OS === 'android') {
          if (!uploadUri.startsWith('file://') && !uploadUri.startsWith('content://')) {
            uploadUri = `file://${uploadUri}`;
          }
        }
        console.log('📤 上传URI:', uploadUri, 'note_id:', serverNoteId);

        const result = await convertDocumentToPdf({
          uploadUri,
          fileName,
          mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
          serverNoteId,
        });

        // 保存原始文件类型（用于样式显示）
        originalFileTypeForWord = fileType; // 保存'word'
        originalFileNameForWord = originalFileName; // 使用最开始保存的原始文件名

        // 更新fileUri为PDF路径（用于PDF查看器）
        fileUri = result.pdfPath;
        fileType = 'pdf'; // 内部使用PDF查看器
        fileName = result.pdfFileName;

        // 标记这是一个转换后的文档，保留原始类型信息
        isConvertedDocument = true;

        console.log('🔄 文件信息已更新为PDF:', {
          fileUri,
          fileType,
          fileName,
          originalType: originalFileTypeForWord,
          originalName: originalFileNameForWord,
        });
      } catch (conversionError) {
        console.error('❌ Word转PDF失败:', conversionError);
        console.error('❌ 错误堆栈:', conversionError.stack);

        if (isNetworkFailure(conversionError)) {
          throw buildNetworkFailureError();
        }

        throw new Error(`Word文档转换失败: ${conversionError.message}`);
      }
    }

    // ✅ 处理PPT文档：上传到后端转换为PDF（异步任务：202 + 轮询 + 下载）
    if (fileType === 'ppt' || fileType === 'pptx') {
      console.log('📊 检测到PPT文档，上传到后端转换为PDF...');

      try {
        const { Platform } = require('react-native');

        // 确保Android平台使用正确的文件URI格式
        let uploadUri = fileUri;
        if (Platform.OS === 'android') {
          if (!uploadUri.startsWith('file://') && !uploadUri.startsWith('content://')) {
            uploadUri = `file://${uploadUri}`;
          }
        }
        console.log('📤 上传URI:', uploadUri, 'note_id:', serverNoteId);

        const result = await convertDocumentToPdf({
          uploadUri,
          fileName,
          mimeType: fileType === 'pptx'
            ? 'application/vnd.openxmlformats-officedocument.presentationml.presentation'
            : 'application/vnd.ms-powerpoint',
          serverNoteId,
        });

        // 保存原始文件类型（用于样式显示）
        originalFileTypeForPPT = fileType; // 保存'ppt'或'pptx'
        originalFileNameForPPT = originalFileName; // 使用最开始保存的原始文件名

        // 更新fileUri为PDF路径（用于PDF查看器）
        fileUri = result.pdfPath;
        fileType = 'pdf'; // 内部使用PDF查看器
        fileName = result.pdfFileName;

        // 标记这是一个转换后的文档，保留原始类型信息
        isConvertedDocument = true;

        console.log('🔄 文件信息已更新为PDF:', {
          fileUri,
          fileType,
          fileName,
          originalType: originalFileTypeForPPT,
          originalName: originalFileNameForPPT,
        });
      } catch (conversionError) {
        console.error('❌ PPT转PDF失败:', conversionError);
        console.error('❌ 错误堆栈:', conversionError.stack);

        if (isNetworkFailure(conversionError)) {
          throw buildNetworkFailureError();
        }

        throw new Error(`PPT文档转换失败: ${conversionError.message}`);
      }
    }

    // ✅ 立即在数据库中创建或查找 Note 记录，获取永久 ID
    console.log('📌 [notesApi] 开始创建/查找永久 Note 记录，文件URI:', fileUri);

    if (!noteId) {
    try {
      const realmService = require('../database/realmService').default;
      const realm = await realmService.getRealm();

      // 使用文件路径作为唯一标识查找已存在的 Note（包括已删除的）
      const existingNote = realm.objects('Note').filtered('pdfPath == $0 OR file_uri == $0 OR file_path == $0', fileUri)[0];

      if (existingNote) {
        // 找到已存在的 Note，使用其 ID
        noteId = existingNote._id;
        console.log('✅ [notesApi] 找到已存在的 Note:', noteId);

        // 如果笔记被标记为删除，恢复它
        if (existingNote.is_deleted) {
          console.log('🔄 [notesApi] 检测到笔记已被删除，正在恢复...');
          realm.write(() => {
            existingNote.is_deleted = false;
            existingNote.deleted_at = null;
            existingNote.updated_at = new Date();
          });
          console.log('✅ [notesApi] 笔记已恢复');
        }
      } else {
        // 创建新的 Note 记录
        noteId = realmService.createObjectId();

        realm.write(() => {
          realm.create('Note', withPreviewMetadata({
            _id: noteId,
            title: formData.title || fileName || '未命名文件',
            type: fileType,
            file_type: fileType,
            file_uri: fileUri,
            file_path: fileUri,
            file_name: fileName,
            pdfPath: fileType === 'pdf' ? fileUri : null,
            created_at: new Date(),
            updated_at: new Date(),
          }), 'modified');
        });

        console.log('✅ [notesApi] 创建新的永久 Note 记录:', noteId, '文件:', fileName);
      }
    } catch (error) {
      console.error('❌ [notesApi] 创建/查找 Note 失败，禁止生成临时ID:', error);
      throw error;
    }
    }

    // 创建metadata对象（填充文件大小与PDF页数）
    let fileSizeBytes = null;
    let pageCount = null;
    try {
      fileSizeBytes = await getFileSizeBytes(fileUri);
      if (fileType === 'pdf') {
        const pdfText = await readPdfText(fileUri);
        pageCount = estimatePdfPageCount(pdfText);
      }
    } catch (metaErr) {
      console.warn('计算文件 metadata 失败:', metaErr);
    }

    const metadataObj = {
      pdfPath: fileType === 'pdf' ? fileUri : null,
      imagePath: fileType === 'image' ? fileUri : null,
      fileSize: fileSizeBytes,
      pageCount: pageCount,
      lastOpenedPage: 1,
      lastOpenedTime: new Date().toISOString(),
    };

    // 将metadata转换为字符串
    const metadataString = JSON.stringify(metadataObj);

    // 检查是否是转换后的文档（Word或PPT转PDF）
    const isConvertedFromWord = isConvertedDocument && originalFileTypeForWord !== null;
    const isConvertedFromPPT = isConvertedDocument && originalFileTypeForPPT !== null;

    // 确定显示类型：如果是转换的文档，使用原始类型；否则使用实际类型
    const displayType = isConvertedFromWord ? 'word' :
                       isConvertedFromPPT ? 'ppt' :
                       fileType;

    // 确定显示用的文件名（带原始后缀）
    const displayFileName = isConvertedFromWord ? originalFileNameForWord :
                           isConvertedFromPPT ? originalFileNameForPPT :
                           fileName;

    const note = {
      // 统一ID字段
      id: noteId, // 使用id作为主要ID字段
      _id: noteId, // 同时设置_id字段，确保兼容性

      title: title,
      content: `导入的${displayType}文件: ${displayFileName}`,
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
      is_synced: false,
      is_deleted: false, // 确保笔记未被删除

      // 统一文件类型标识 - 保留原始类型用于显示
      type: displayType, // 显示类型（word/ppt/pdf）
      file_type: displayType, // 同时设置file_type字段

      // 内部使用的实际文件类型（用于查看器选择）
      viewer_type: fileType, // 实际查看器类型（pdf）
      original_type: isConvertedFromWord ? originalFileTypeForWord :
                     isConvertedFromPPT ? originalFileTypeForPPT :
                     fileType, // 原始文件类型

      // 文件信息 - 使用原始文件名用于样式显示
      file_name: displayFileName, // 显示用文件名（带原始后缀.docx/.pptx）
      pdf_file_name: fileName, // PDF文件名（.pdf后缀）
      original_file_name: displayFileName, // 原始文件名
      file_uri: fileUri,
      uri: fileUri, // 添加uri字段作为备用
      path: fileUri, // 添加path字段作为备用
      file_path: fileUri, // 添加file_path字段作为备用
      url: fileUri, // 添加url字段作为备用

      imported: true,
      is_offline: true, // 标记为离线笔记
      is_converted: isConvertedFromWord || isConvertedFromPPT, // 标记是否是转换的文档

      // 添加预览图片 - 根据显示类型设置，保持原始文档的样式
      preview_image: displayType === 'pdf' ? 'https://img-blog.csdnimg.cn/20200627111426602.png' : null,

      // 添加metadata，确保是字符串类型
      metadata: metadataString,

      // 确保tags是字符串数组
      tags: [],
    };

    // 记录导入信息
    console.log('导入的笔记对象:', JSON.stringify({
      id: note.id,
      _id: note._id,
      type: note.type,
      file_type: note.file_type,
      file_uri: note.file_uri,
    }, null, 2));

    // 保存到离线存储
    console.log('尝试保存笔记到离线存储');
    const realm = await realmService.getRealm();
    // 写入侧打标：导入笔记同样产出列表预览元数据（与 createNote/updateNote 同一个 helper），
    // 否则首页轻量 summary 无法渲染这些条目的摘要（WS-L 的未打标保护会整体回退全量查询）。
    const taggedNote = withPreviewMetadata(note);
    let savedNote;
    realm.write(() => {
      // 使用'modified'模式：如果Note已存在则更新，不存在则创建
      savedNote = realm.create('Note', taggedNote, 'modified');
    });
    console.log('✅ 笔记保存成功:', {
      id: savedNote._id,
      title: savedNote.title,
      is_deleted: savedNote.is_deleted,
    });

    // 不再保存到MongoDB数据库
    console.log('根据用户要求，不保存到MongoDB数据库，只保存到本地数据库');

    // 使用本地存储导入文件，不尝试在线导入
    console.log('使用本地存储导入文件，不尝试在线导入');

    // 返回本地导入的结果，包含完整的笔记对象
    console.log('准备返回导入结果');

    // 将Realm对象转换为普通对象
    const noteToReturn = {
      _id: savedNote._id,
      id: savedNote._id,
      title: savedNote.title,
      content: savedNote.content,
      type: savedNote.type, // 显示类型（word/ppt）
      file_type: savedNote.file_type, // 显示类型（word/ppt）
      viewer_type: savedNote.viewer_type || savedNote.type, // 查看器类型（pdf）
      original_type: savedNote.original_type || savedNote.type, // 原始类型
      file_name: savedNote.file_name,
      original_file_name: savedNote.original_file_name || savedNote.file_name, // 原始文件名
      file_uri: savedNote.file_uri,
      uri: savedNote.file_uri,
      path: savedNote.file_uri,
      file_path: savedNote.file_uri,
      url: savedNote.file_uri,
      pdfPath: savedNote.pdfPath,
      created_at: savedNote.created_at,
      updated_at: savedNote.updated_at,
      is_deleted: savedNote.is_deleted,
      is_synced: savedNote.is_synced,
      imported: savedNote.imported,
      is_converted: savedNote.is_converted || false, // 是否是转换的文档
      preview_image: savedNote.preview_image,
      metadata: savedNote.metadata,
      tags: savedNote.tags || [],
    };

    return {
      success: true,
      data: {
        ...noteToReturn,
        message: `导入${fileType}成功`,
        note_id: savedNote._id,
        isOffline: true,
      },
      isOffline: true,
    };
  } catch (error) {
    console.error('导入PDF过程中出错:', error);
    if (networkErrorService.isNetworkError(error)) {
      networkErrorService.handleApiError(error, {
        context: '导入PDF笔记',
        customMessage: '网络连接失败，无法导入PDF笔记',
      });
    }
    throw error;
  }
};

/**
 * 根据ID获取笔记详情
 * @param {string} id 笔记ID
 * @returns {Promise} 笔记详情
 */
const getById = async (id) => {
  try {
    console.log(`开始获取笔记详情 (ID: ${id})`);

    // 检查ID是否有效
    if (!id) {
      console.error('无效的笔记ID:', id);
      throw new Error('无效的笔记ID');
    }

    // 从离线存储获取笔记
    const realm = await realmService.getRealm();
    const note = realm.objectForPrimaryKey('Note', id);

    if (!note) {
      console.warn(`未找到ID为${id}的笔记`);
      throw new Error('未找到笔记');
    }

    console.log('成功获取到笔记详情:', note);

    // 统一ID字段和文件类型标识
    const unifiedNote = { ...note };

    // 统一ID字段 - 使用id作为主要ID字段，_id作为兼容字段
    const noteId = note.id || note._id || id;
    unifiedNote.id = noteId;
    unifiedNote._id = noteId;

    // 统一文件类型标识 - 使用type作为主要类型字段，file_type作为兼容字段
    if (note.file_type && !note.type) {
      unifiedNote.type = note.file_type;
    } else if (note.type && !note.file_type) {
      unifiedNote.file_type = note.type;
    }

    // 特殊处理PDF文件
    if ((unifiedNote.type === 'pdf' || unifiedNote.file_type === 'pdf') && unifiedNote.file_uri) {
      // 确保两个类型字段都设置为pdf
      unifiedNote.type = 'pdf';
      unifiedNote.file_type = 'pdf';

      // 确保metadata存在并设置pdfPath
      unifiedNote.metadata = unifiedNote.metadata || {};
      unifiedNote.metadata.pdfPath = unifiedNote.file_uri;
    }

    console.log('统一后的笔记数据:', {
      id: unifiedNote.id,
      _id: unifiedNote._id,
      type: unifiedNote.type,
      file_type: unifiedNote.file_type,
    });

    return {
      success: true,
      data: unifiedNote,
    };
  } catch (error) {
    console.error(`获取笔记详情失败 (ID: ${id}):`, error);
    if (networkErrorService.isNetworkError(error)) {
      networkErrorService.handleApiError(error, {
        context: '获取笔记详情',
        customMessage: '网络连接失败，无法获取笔记详情',
      });
    }
    throw error;
  }
};

// 导出API对象
const notesApi = {
  getAllNotes,
  getAllNotesSummaries,
  importNote,
  getById, // 添加getById方法
  // 添加其他API方法
  getNote: async (id) => {
    try {
      console.log(`尝试获取笔记 (ID: ${id})`);

      // 检查ID是否有效
      if (!id) {
        console.error('无效的笔记ID:', id);
        throw new Error('无效的笔记ID');
      }

      // 1. 首先尝试从Redux状态获取笔记
      try {
        const { store } = require('../../store');
        const state = store.getState();

        // 检查Redux状态中是否有该笔记
        if (state.notes && state.notes.entities) {
          // 尝试使用id和_id两种方式查找
          const noteById = state.notes.entities[id];

          if (noteById) {
            console.log(`从Redux状态获取到笔记 (ID: ${id})`);
            return {
              success: true,
              data: noteById,
            };
          }

          // 如果没有找到，尝试在所有实体中查找匹配的_id
          const allNotes = Object.values(state.notes.entities);
          const noteByAltId = allNotes.find(note =>
            (note._id && note._id === id) ||
            (note.id && note.id === id)
          );

          if (noteByAltId) {
            console.log('从Redux状态获取到笔记 (通过替代ID匹配)');
            return {
              success: true,
              data: noteByAltId,
            };
          }
        }
      } catch (reduxError) {
        console.warn('从Redux获取笔记失败:', reduxError);
      }

      // 2. 如果Redux状态中没有该笔记，尝试从离线存储获取
      console.log(`尝试从离线存储获取笔记 (ID: ${id})`);
      try {
        const realm = await realmService.getRealm();
        const note = realm.objectForPrimaryKey('Note', id);

        if (note) {
          console.log(`从离线存储获取到笔记 (ID: ${id})`);

          // 确保ID字段一致
          const unifiedNote = {
            ...note,
            id: note.id || note._id || id,
            _id: note._id || note.id || id,
          };

          return {
            success: true,
            data: unifiedNote,
          };
        }
      } catch (storageError) {
        console.warn('从离线存储获取笔记失败:', storageError);
      }

      // 3. 尝试获取最近的笔记，看是否有匹配的
      try {
        console.log('尝试从最近笔记中查找');
        const realm = await realmService.getRealm();
        const recentNotes = realm.objects('Note')
          .filtered('is_deleted = false')
          .sorted('updated_at', true)
          .slice(0, 20);

        if (recentNotes && recentNotes.length > 0) {
          // 查找匹配的笔记
          const matchingNote = recentNotes.find(n =>
            (n._id && (n._id === id || n._id.toString().includes(id))) ||
            (n.id && (n.id === id || n.id.toString().includes(id)))
          );

          if (matchingNote) {
            console.log('从最近笔记中找到匹配的笔记:', matchingNote._id || matchingNote.id);
            return {
              success: true,
              data: matchingNote,
            };
          }
        }
      } catch (recentError) {
        console.warn('从最近笔记中查找失败:', recentError);
      }

      // 4. 所有来源均未命中，显式失败
      console.log(`未找到笔记 (ID: ${id})`);
      throw new Error('未找到笔记');
    } catch (error) {
      console.error(`获取笔记失败 (ID: ${id}):`, error);
      throw error;
    }
  },
  createNote: async (noteData) => {
    try {
      const mutationMetadata = await createNoteMutationMetadata(noteData);
      // 缺失/空 user_id 时回填 owner，避免再产生无主记录
      const ownerId = await resolveNoteOwnerId(noteData && noteData.user_id);
      // 保存到离线存储
      const realm = await realmService.getRealm();
      let persistedNote;
      realm.write(() => {
        // 写入侧打标：把预览元数据（previewText/徽标）合并进 metadata
        const payload = withPreviewMetadata({ ...noteData });
        const createdId = payload._id || payload.id || realmService.createObjectId();
        payload._id = createdId;
        payload.id = createdId;
        payload.deviceId = mutationMetadata.deviceId;
        payload.clientOpId = mutationMetadata.clientOpId;
        payload.type = payload.type || 'text';
        if (ownerId) {
          payload.user_id = ownerId;
        }
        const normalizedPayload = toRealmNotePayload(payload, createdId, {
          created_at: payload.created_at || new Date(),
        });
        normalizedPayload.dataHash = generateNoteDataHash(normalizedPayload);
        // 使用'modified'模式：如果Note已存在则更新，不存在则创建
        persistedNote = realm.create('Note', normalizedPayload, 'modified');
      });
      await enqueueNoteMutation(realm, persistedNote, 'create', mutationMetadata);
      await pushNoteSafe(persistedNote, realm);
      // 增量索引：新建的笔记立刻可搜（失败只告警，不阻断保存）
      upsertNoteIndexSafe(realm, persistedNote);
      return { success: true, data: { ...persistedNote, id: persistedNote.id || persistedNote._id, _id: persistedNote._id || persistedNote.id } };
    } catch (error) {
      throw error;
    }
  },
  updateNote: async (id, noteData) => {
    try {
      const mutationMetadata = await createNoteMutationMetadata(noteData);
      // 确保tags是数组格式
      const safeNoteData = { ...noteData };
      if (safeNoteData.tags && typeof safeNoteData.tags === 'object' && !Array.isArray(safeNoteData.tags)) {
        // 如果tags是对象但不是数组，尝试提取results属性作为数组
        safeNoteData.tags = Array.isArray(safeNoteData.tags.results) ? safeNoteData.tags.results : [];
      } else if (!Array.isArray(safeNoteData.tags)) {
        // 确保tags始终是数组
        safeNoteData.tags = [];
      }

      // 更新到离线存储
      const realm = await realmService.getRealm();
      // 无主历史笔记在更新时补 owner：显式 user_id > 现有 owner > 当前用户解析
      const existingNote = realm.objectForPrimaryKey('Note', id);
      const ownerId = await resolveNoteOwnerId(safeNoteData.user_id || (existingNote && existingNote.user_id));
      let result;
      realm.write(() => {
        const currentNote = realm.objectForPrimaryKey('Note', id);
        // 写入侧打标：对「历史 metadata + 本次更新」做增量合并，保留调用方已有键
        const mergedPayload = withPreviewMetadata({
          ...toPlainRecord(currentNote),
          ...safeNoteData,
          _id: id,
          id,
          deviceId: mutationMetadata.deviceId,
          clientOpId: mutationMetadata.clientOpId,
          dataHash: generateNoteDataHash({ ...toPlainRecord(currentNote), ...safeNoteData }),
        });
        if (ownerId) {
          mergedPayload.user_id = ownerId;
        }
        // 使用'modified'模式：如果Note已存在则更新，不存在则创建
        result = realm.create('Note', toRealmNotePayload(mergedPayload, id), 'modified');
      });
      await enqueueNoteMutation(realm, result, 'update', mutationMetadata);
      await pushNoteSafe(result, realm);
      // 增量索引：更新后的标题/正文/标签立刻反映到搜索
      upsertNoteIndexSafe(realm, result);
      return { success: true, data: { ...toPlainRecord(result), id, _id: id } };
    } catch (error) {
      throw error;
    }
  },
  deleteNote: async (id) => {
    try {
      // 从离线存储删除
      const realm = await realmService.getRealm();
      const note = realm.objectForPrimaryKey('Note', id);
      const mutationMetadata = await createNoteMutationMetadata(note || { _id: id });
      realm.write(() => {
        if (!note) {
          throw new Error('Note not found');
        }
        note.is_deleted = true;
        note.deleted_at = new Date();
        note.deviceId = mutationMetadata.deviceId;
        note.clientOpId = mutationMetadata.clientOpId;
      });
      await enqueueNoteMutation(realm, note, 'delete', mutationMetadata);
      await deleteNoteOnServer(
        getNoteServerId(note) || toServerNoteId(note._id)
      );
      // 索引同步：软删搜索索引，避免已删除笔记继续被搜到（失败只告警）
      removeNoteIndexSafe(realm, id);
      return { success: true };
    } catch (error) {
      throw error;
    }
  },
  recognizeHandwriting: async () => {
    throw new Error('recognizeHandwriting 尚未实现，禁止返回占位成功结果');
  },
  uploadImage: async (imageData, noteId = null) => {
    const image = getFormPart(imageData, ['image', 'file']) || imageData?.image || imageData;
    const resolvedNoteId = noteId || getFormPart(imageData, ['note_id', 'note']);

    if (!image || !resolvedNoteId) {
      throw new Error('上传图片需要有效的图片文件和笔记ID');
    }

    if (!networkService.isOnline()) {
      throw new Error('图片上传需要联网，请连接网络后重试');
    }

    // 后端 attachment 视图按服务端笔记 UUID 查找（backend/notes/views/attachment.py:104）
    // 本地 id 必须先上行或使用已回写的 metadata.server_id，否则在线也会 404。
    const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
    let serverNoteId = String(resolvedNoteId);
    if (!UUID_PATTERN.test(serverNoteId)) {
      const realm = await realmService.getRealm();
      const note = await getNoteFromRealm(realm, resolvedNoteId);
      if (!note) {
        throw new Error('找不到要上传图片的笔记，请先保存笔记');
      }

      serverNoteId = getNoteServerId(note) || '';
      if (!serverNoteId) {
        const pushed = await pushNoteSafe(note, realm);
        if (!pushed.pushed) {
          throw new Error(
            pushed.reason === 'offline'
              ? '图片上传需要联网（笔记尚未同步）'
              : '笔记同步失败，无法上传图片，请稍后重试'
          );
        }
        serverNoteId = pushed.serverId;
      }
    }

    const payload = new FormData();
    payload.append('file', image);
    payload.append('note', String(serverNoteId));

    const response = await instance.post(API_ENDPOINTS.NOTES.ATTACHMENTS, payload, {
      headers: { 'Content-Type': 'multipart/form-data' },
    });
    return normalizeAttachmentResponse(response);
  },
  autoSaveNote: async (id, noteData = {}) => {
    const realm = await realmService.getRealm();
    const currentNote = await getNoteFromRealm(realm, id);
    let savedNote;
    realm.write(() => {
      const payload = toRealmNotePayload(currentNote, id, {
        ...noteData,
        dataHash: generateNoteDataHash({ ...toPlainRecord(currentNote), ...noteData }),
      });
      savedNote = realm.create('Note', withPreviewMetadata(payload), 'modified');
      createNoteBackup(realm, savedNote, { backupType: 'auto', description: '自动保存' });
    });
    return toPlainRecord(savedNote);
  },
  getNoteHistory: async (id) => {
    const realm = await realmService.getRealm();
    await getNoteFromRealm(realm, id);
    const backups = getNoteBackups(realm, id);
    return backups.map((backup, index) => backupToVersion(backup, backups.length - index));
  },
  getNoteVersion: async (id, versionId) => {
    const realm = await realmService.getRealm();
    await getNoteFromRealm(realm, id);
    const backups = getNoteBackups(realm, id);
    const backup = findBackupByVersionId(backups, versionId);
    if (!backup) {
      throw new Error('未找到历史版本');
    }
    return backupToVersion(backup, backups.length - backups.indexOf(backup));
  },
  restoreNoteVersion: async (id, versionId) => {
    const realm = await realmService.getRealm();
    const currentNote = await getNoteFromRealm(realm, id);
    const backups = getNoteBackups(realm, id);
    const backup = findBackupByVersionId(backups, versionId);
    if (!backup) {
      throw new Error('未找到历史版本');
    }

    const restoredVersion = backupToVersion(backup, backups.length - backups.indexOf(backup));
    let restoredNote;
    realm.write(() => {
      createNoteBackup(realm, currentNote, { backupType: 'manual', description: `恢复前备份 v${restoredVersion.version_number}` });
      restoredNote = realm.create('Note', withPreviewMetadata(toRealmNotePayload(currentNote, id, {
        title: restoredVersion.title,
        content: restoredVersion.content,
        tags: restoredVersion.tags,
        metadata: restoredVersion.metadata,
        type: restoredVersion.type,
        dataHash: generateNoteDataHash(restoredVersion),
        is_synced: false,
        syncStatus: 'pending',
      })), 'modified');
    });
    return toPlainRecord(restoredNote);
  },
  saveOfflineNote: async (note) => {
    const source = toPlainRecord(note);
    // 无主笔记补 owner，保证 Note 与 OfflineQueue 的 user_id 一致
    const ownerId = await resolveNoteOwnerId(source.user_id);
    if (ownerId) {
      source.user_id = ownerId;
    }
    const noteId = normalizeNoteId(source) || String(realmService.createObjectId());
    const clientOpId = source.clientOpId || `offline_${realmService.createObjectId()}`;
    const realm = await realmService.getRealm();
    // 写入侧打标：离线保存同样产出列表预览元数据
    const payloadSource = withPreviewMetadata(source);
    let savedNote;
    realm.write(() => {
      savedNote = realm.create('Note', toRealmNotePayload(payloadSource, noteId, {
        clientOpId,
        dataHash: generateNoteDataHash(source),
        is_synced: false,
        syncStatus: 'offline',
      }), 'modified');

      // 幂等判定直接走 Realm 查询，避免离线队列全量 materialize（RISK-PERF-002）
      const pendingOperation = realm
        .objects('OfflineQueue')
        .filtered('clientOpId == $0 AND status != "synced"', clientOpId)[0];
      if (!pendingOperation) {
        const now = new Date();
        realm.create('OfflineQueue', {
          _id: `offline_note_${noteId}_${clientOpId}`,
          entity_id: noteId,
          entity_type: 'Note',
          operation: source._id || source.id ? 'update' : 'create',
          data: JSON.stringify(toPlainRecord(savedNote)),
          status: 'pending',
          retry_count: 0,
          created_at: now,
          updated_at: now,
          updatedAt: now,
          clientOpId,
          user_id: source.user_id || null,
          priority: 0,
        }, 'modified');
      }
    });

    // 增量索引：离线保存的笔记在本地可搜（失败只告警，不阻断保存）
    upsertNoteIndexSafe(realm, savedNote);

    return {
      success: true,
      note: { ...toPlainRecord(savedNote), isOffline: true },
      isOffline: true,
    };
  },
  getNoteCategories: async () => {
    const realm = await realmService.getRealm();
    const categories = Array.from(realm.objects('Category'))
      .filter(category => category.is_deleted !== true)
      .map(toPlainRecord)
      .sort((left, right) => String(left.name || '').localeCompare(String(right.name || ''), 'zh-CN'));
    return {
      success: true,
      data: categories,
      isOffline: true,
    };
  },
};

export default notesApi;
