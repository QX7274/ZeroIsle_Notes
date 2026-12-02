/**
 * 上传服务（已废弃 / DEPRECATED）
 *
 * 历史原因：本服务把数据 POST 到后端并不存在的接口：
 *   POST /upload
 *   POST /{collection}/{recordId}/upload
 * 这些路径在服务端没有对应路由，只会 404。真实文件上传应使用
 * `src/services/files/chunkedUploadService.js` 的分片上传链路（init / chunk / complete / cancel）。
 *
 * 消费方情况：本服务仅被 `src/components/upload/UploadButton.js` 引用，
 * 而该组件没有被任何 screen / navigation 渲染（死代码）。为满足契约门禁并避免
 * "调用看似成功、线上 404"，这里保留原有方法名，但上传类方法一律显式抛错；
 * 队列查询类方法返回空结果，便于潜在调用方安全处理。
 */

const DEPRECATED_MESSAGE =
  'uploadService 已废弃：其后端上传接口不存在，请改用 src/services/files/chunkedUploadService.js 的分片上传链路';

class UploadService {
  async initialize() {
    return Promise.resolve();
  }

  async uploadData() {
    throw new Error(`${DEPRECATED_MESSAGE}（uploadData 不再提供）`);
  }

  async uploadFile() {
    throw new Error(`${DEPRECATED_MESSAGE}（uploadFile 不再提供）`);
  }

  async processUploadQueue() {
    throw new Error(`${DEPRECATED_MESSAGE}（processUploadQueue 不再提供）`);
  }

  async getUploadQueue() {
    return [];
  }

  async clearUploadQueue() {
    return true;
  }

  async removeFromUploadQueue() {
    return false;
  }
}

// 创建单例实例
const uploadService = new UploadService();

export default uploadService;
