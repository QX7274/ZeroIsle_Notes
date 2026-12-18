# 离线服务

客户端离线能力基于 **Realm 本地库 + 离线队列**，MongoDB 只存在于服务端，客户端通过
后端 REST API（`src/services/api`）访问，不保存、也不应当出现任何数据库连接串或账号。

## 数据边界

- **本地**：Realm（笔记、画布、标签、分类、离线队列等），可离线读写。
- **服务端**：MongoDB，仅由 Django 后端连接。
- **客户端**：不直连 MongoDB，没有 Atlas URI、用户名或密码配置。

> 旧版本 README 曾写入 Atlas 连接串并宣称「客户端使用 MongoDB 存储」，与当前实现不符，
> 已删除；如看到历史文档中的 Atlas URI 片段，以本文件为准。

## 文件结构

- **getNotes.js**：离线笔记查询与 owner 解析（`resolveLocalOwnerId` 等）。
- **infiniteCanvasStorage.js**：基于 Realm `canvases` 集合的画布存取（创建/获取/保存/删除）。
- **offlineSyncService.js**：离线同步服务，负责网络恢复监听、定时同步、同步队列与失败重试。
- **index.js**：统一导出 `infiniteCanvasStorage` 与 `offlineSyncService`。

## 能力现状（以代码为准）

已实现：

- 离线画布/笔记的本地存取（Realm）。
- 网络恢复与定时触发的同步（`offlineSyncService`，间隔与开关来自配置：`sync.interval` 默认 5 分钟，`sync.autoSync === false` 时不定时启动）。
- 同步队列、同步中状态与失败重试：
  - `OfflineQueue` 成功后标 `synced`，同 `clientOpId`（或无 `clientOpId` 时同实体+操作）的待处理重复项一并收敛；失败累加 `retry_count`，最多自动重试 3 次后退避结束并标 `failed`，之后需在同步失败面板手动重试。
  - `SyncInfo` 成功后标 `synced` 并从内存队列移除；`cleanSyncQueue` 只清理 7 天前的已同步项。
- 同步状态查询 `getSyncStatus()`（初始化、同步中、上次同步时间、队列长度、在线与自动同步开关）。UI 通过 `useSyncStatus` 定时轮询并读取失败明细；本服务**没有**推送式同步状态事件。

实际重放范围（以 `processOfflineQueue` / `processSyncItem` 为准）：

- `OfflineQueue`：`note` 走 `/sync/notes/`；`attachment` 上传文件本体并补一条笔记快照；`annotation` 走注释 REST（含本地 id→服务端 UUID 映射）。其他实体类型显式抛错并保留在队列，不再写本地后伪装成功。
- `SyncInfo`：仅 `tag` 有真实 REST 重放（按名称解析服务端 UUID）；其他类型显式失败。

未实现 / 不在本目录：

- 完整的冲突合并策略闭环（冲突字段与保留规则仍在逐步补齐）。
- 增量同步协议、智能预取、离线 AI 模型——旧版 README 有宣称，但本目录没有对应实现。
- 客户端直接连接 MongoDB / Atlas。

## 使用方法

### 无限画布存储服务

```javascript
import infiniteCanvasStorage from '../../services/offline/infiniteCanvasStorage';

// 初始化无限画布存储服务
async function initializeCanvasStorage() {
  try {
    await infiniteCanvasStorage.initialize();
    console.log('无限画布存储服务初始化成功');
    return true;
  } catch (error) {
    console.error('无限画布存储服务初始化失败:', error);
    return false;
  }
}

// 获取所有画布
async function getAllCanvases() {
  try {
    const canvases = await infiniteCanvasStorage.getCanvases();
    console.log(`获取到 ${canvases.length} 个画布`);
    return canvases;
  } catch (error) {
    console.error('获取画布失败:', error);
    return [];
  }
}

// 获取特定画布
async function getCanvas(canvasId) {
  try {
    const canvas = await infiniteCanvasStorage.getCanvas(canvasId);
    console.log('获取画布成功:', canvas.title);
    return canvas;
  } catch (error) {
    console.error('获取画布失败:', error);
    return null;
  }
}

// 保存画布
async function saveCanvas(canvas) {
  try {
    const success = await infiniteCanvasStorage.saveCanvas(canvas);
    console.log('保存画布' + (success ? '成功' : '失败'));
    return success;
  } catch (error) {
    console.error('保存画布失败:', error);
    return false;
  }
}

// 删除画布
async function deleteCanvas(canvasId) {
  try {
    const success = await infiniteCanvasStorage.deleteCanvas(canvasId);
    console.log('删除画布' + (success ? '成功' : '失败'));
    return success;
  } catch (error) {
    console.error('删除画布失败:', error);
    return false;
  }
}
```

### 离线存储（Realm）

```javascript
import realmService from '../../services/database/realmService';

// 初始化离线存储服务
async function initializeOfflineStorage() {
  try {
    await realmService.initialize();
    console.log('离线存储服务初始化成功');
    return true;
  } catch (error) {
    console.error('离线存储服务初始化失败:', error);
    return false;
  }
}

// 读取本地笔记（realmService 只暴露 getRealm/objects 等，不提供 getCanvases）
async function getAllNotes() {
  try {
    const realm = await realmService.getRealm();
    const notes = realm.objects('Note');
    console.log(`获取到 ${notes.length} 条笔记`);
    return notes;
  } catch (error) {
    console.error('获取笔记失败:', error);
    return [];
  }
}
```

## 注意事项

- 所有数据库操作都是异步的，使用 `async/await` 处理。
- 同步在后台进行，不阻塞用户界面；失败时保留队列项并按指数退避重试，最多自动重试 3 次，之后进入失败状态，避免静默丢数据。
- 离线状态下 UI 通过 `OfflineBanner` / `SyncIndicator` 提示；联网后自动重放队列。自动重试耗尽的项不会静默消失，可在同步失败面板手动重试（`syncFailureService`）。
- 冲突处理、跨设备往返与真实断网恢复仍需设备级验证，详见
  `docs/测试证据索引.md` 与 `docs/风险与阻塞清单.md`。
