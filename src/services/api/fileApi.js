/**
 * 文件API服务（已废弃 / DEPRECATED）
 *
 * 历史原因：本模块调用的是后端并不存在的 REST 资源：
 *   GET    /files/
 *   GET    /files/{id}/
 *   POST   /files/upload/
 *   PUT    /files/{id}/
 *   DELETE /files/{id}/
 *   GET    /files/{id}/download/
 *   GET    /notes/{noteId}/files/
 * 这些路径在服务端没有对应路由，实际请求只会 404。
 *
 * 真实可用的文件链路是分片上传服务 `src/services/files/chunkedUploadService.js`
 * （对应后端 init / chunk / complete / cancel / status 接口）。任何文件读写都应改走它：
 *
 *   import chunkedUploadService from '../files/chunkedUploadService';
 *   await chunkedUploadService.startUpload({ uri, size, name, type, noteId, onProgress });
 *
 * 为避免"调用看似成功、线上 404"，这里保留原有方法名但一律显式抛错，
 * 而不是静默回退到本地适配器。仓库内已无运行时消费者（仅 `./index.js` 再导出）。
 */

const DEPRECATED_MESSAGE =
  'fileApi 已废弃：其后端文件接口不存在，请改用 src/services/files/chunkedUploadService.js 的分片上传链路';

function deprecated(method) {
  return async function deprecatedMethod() {
    throw new Error(`${DEPRECATED_MESSAGE}（${method} 不再提供）`);
  };
}

const fileApi = Object.freeze({
  __deprecated: true,
  getFiles: deprecated('getFiles'),
  getFile: deprecated('getFile'),
  uploadFile: deprecated('uploadFile'),
  updateFile: deprecated('updateFile'),
  deleteFile: deprecated('deleteFile'),
  downloadFile: deprecated('downloadFile'),
  getNoteFiles: deprecated('getNoteFiles'),
});

export default fileApi;
