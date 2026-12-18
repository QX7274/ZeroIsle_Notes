# 存储服务目录

本目录包含与数据存储相关的服务。客户端使用 Realm 作为本地存储，不再使用 SQLite 或 AsyncStorage；不直接连接 MongoDB。

## 文件列表

- **index.js**：导出 `storageService` / `realmStorageService`（两者都是 `realmService` 的别名）、`offlineDataService` 与 `STORAGE_KEYS`。
- **offlineDataService.js**：通用离线操作队列，把操作写入 Realm `StorageItem`，网络恢复后按 `/{collection}/` 调用后端 REST。它**不提供** `setItem/getItem` 键值接口，真实笔记同步以 `services/offline/offlineSyncService` 的 `OfflineQueue` 为准。

## 数据边界

- **本地**：Realm，可离线读写。
- **服务端**：MongoDB，仅由 Django 后端连接；客户端通过后端 REST API 访问。
- **客户端**：不保存数据库连接串、用户名或密码。旧版 README 曾写入 Atlas URI，已删除。

## 使用方法

`storageService` 是 `realmService` 的别名，调用的是 Realm 对象接口，而不是键值存储：

```javascript
import realmService from '../services/database/realmService';

await realmService.initialize();
const realm = await realmService.getRealm();

// 按主键读取笔记
const note = realm.objectForPrimaryKey('Note', noteId);

// 查询未删除笔记
const notes = realm.objects('Note').filtered('is_deleted != true');
```

> 旧文档中的 `storageService.setItem/getItem/removeItem` 从未在 `realmService` 实现，已删除，避免调用方按错误 API 接入。

## 离线支持

`offlineDataService` 把离线操作序列化进 `StorageItem` 的同步队列；网络恢复后，按操作类型调用：

- `create` → `POST /{collection}/`
- `update` → `PUT /{collection}/{id}/`
- `delete` → `DELETE /{collection}/{id}/`

它不连接 MongoDB Atlas，也不保证 `collection` 名一定对应可用的后端路由；具体业务（笔记、附件、注释）的真实重放由 `services/offline/offlineSyncService` 的 `OfflineQueue` 负责。

```javascript
import offlineDataService from '../services/storage/offlineDataService';

await offlineDataService.initialize();
await offlineDataService.addToSyncQueue('create', 'notes', recordId, payload);
// 在线时 addToSyncQueue 会尝试立即 syncData()；
// 离线、队列为空或同步已在进行时 syncData() 会显式抛错，不再静默成功。
```

## 上传服务

**不要使用** `services/upload/uploadService`：其历史接口 `POST /upload`、`POST /{collection}/{id}/upload` 在后端不存在，方法现在一律显式抛错。

真实文件上传请使用 `src/services/files/chunkedUploadService.js` 的分片链路（`startUpload / pauseUpload / resumeUpload / cancelUpload`），后端接口位于 `backend/notes/views/chunked_upload.py`，挂载在 `/api/v1/files/upload/*`。
