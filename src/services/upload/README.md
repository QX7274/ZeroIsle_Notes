# 上传服务（已废弃）

> 本目录的 `uploadService` 已废弃。历史实现把数据 POST 到后端不存在的 `/upload`、`/{collection}/{recordId}/upload`，线上只会 404。为避免「调用看似成功、实际没有上传」，`uploadData`、`uploadFile`、`processUploadQueue` 现在一律显式抛错。

## 文件列表

- **uploadService.js**：废弃的旧上传服务，仅保留方法名以兼容潜在调用方；上传类方法抛错。
- **index.js**：上传服务索引。

## 当前行为

| 方法 | 行为 |
|---|---|
| `uploadData()` | 抛出「已废弃」错误，不再提供数据上传 |
| `uploadFile()` | 抛出「已废弃」错误，不再提供文件上传 |
| `processUploadQueue()` | 抛出「已废弃」错误 |
| `getUploadQueue()` | 返回空数组（不再持久化上传队列） |
| `clearUploadQueue()` | 返回 `true` |
| `removeFromUploadQueue()` | 返回 `false` |

本服务**不提供**离线上传队列、进度回调或失败自动重试；旧 README 对这些能力的描述与代码不符，已删除。

## 真实上传入口

请使用 `src/services/files/chunkedUploadService.js` 的分片上传链路：

```javascript
import chunkedUploadService from '../services/files/chunkedUploadService';

const session = await chunkedUploadService.startUpload({
  uri: localFileUri,
  size: fileSize,
  name: fileName,
  type: mimeType,
  noteId,
  onProgress: progress => {
    console.log(`上传进度: ${progress}%`);
  },
});
```

支持暂停/恢复/取消（`pauseUpload` / `resumeUpload` / `cancelUpload`），后端接口为 `/api/v1/files/upload/init|chunk|complete|cancel|status`（`backend/notes/views/chunked_upload.py`）。

## 消费方

`uploadService` 仅被 `src/components/upload/UploadButton.js` 引用，而该组件没有被任何 screen / navigation 渲染，属于死代码；新代码不要接入本目录。
