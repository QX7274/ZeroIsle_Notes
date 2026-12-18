# 未完成任务清单与后续开发指导（Pending Work Guide）

本文档用于指导后续开发，聚焦两大范围：
- 数据同步一致性与稳定性（Realm + MongoDB Device Sync）
- 移动端性能与稳定性（10 万条笔记、500MB 附件）

> 说明：当前仓库已完成 Custom JWT 认证链路收敛、Sync Realm 打开路径与最小 Flexible Sync 订阅集接入、
> Note 字段级合并、里程碑 3（冲突审计/deviceId/幂等）、里程碑 4 客户端缓存链路与 10 万条查询整改的主体部分。
> 以下为**仍未完成/需补齐**的任务，按里程碑与优先级组织；已完成项保留结论与证据，便于复验。

---

## 里程碑 2（Device Sync）

> 任务映射：GAP-001 / GAP-002 / GAP-003（详见 `docs/DOC_GAP_TRACKER.md`）

### 2.1 Realm App 控制台配置（阻塞真实联调）
- **目标**：让 Custom JWT + Flexible Sync 在真实环境可用。
- **需要完成**：
  - **Realm App ID**：提供正式 App ID，并注入到客户端配置（严禁硬编码敏感信息）。
  - **JWT 验签配置**：
    - 选择算法（推荐 RS256）
    - 配置 JWKS 或公钥
    - 明确 `sub`/`user_id` 到 Realm user id 的映射
    - 令牌过期策略与续期策略
  - **Flexible Sync 权限规则**：
    - 基于 `user_id`（或选定 ownerId 字段）限制 read/write
    - 确认所有同步集合（Note/Attachment/OfflineQueue/SyncInfo 等）规则一致
- **验收**：
  - 2 台设备同账号：离线编辑 -> 上线同步成功（TTE P95）
  - 2 个账号：互不可见数据
- **状态**：`BLOCKED`（外部控制台条件未提供）。

### 2.2 Subscriptions 与 ownerId/user_id 对齐
- **现状**：客户端订阅条件使用 `user_id == user.id`。
- **风险**：Realm user.id 不一定等于业务 user_id。
- **建议**：二选一并全链路对齐：
  - **方案 A**：以 Realm user.id 作为 user_id（后端 JWT `sub`=业务 user_id 也可，但需确保一致）
  - **方案 B**：以业务 user_id 作为 ownerId，JWT 中携带并在 Realm 中作为字段写入；订阅条件改为 ownerId
- **工作项**：
  - 统一字段命名：`user_id` vs `ownerId`
  - 在 create/update 写入入口强制写入 owner 字段
- **状态**：`BLOCKED`（依赖 2.1 的 App/JWT 配置）。

### 2.3 Sync 错误恢复与 Client Reset 策略
- **需要补齐**：
  - Sync Session 错误分类：网络/权限/会话过期/Client Reset ✅ **已完成（2026-09-28）**
  - 重试策略（指数退避 + 上限 + 可取消）✅ **已完成（2026-09-28）**
  - Client Reset：备份 Realm 文件 + 引导恢复（避免数据丢失）✅ **基础设施已完成（2026-09-28）**，
    真实回调接线待 Realm Sync 启用（本仓库 realm 20.1.0 未导出 ClientResetError）
- **已落地实现（2026-09-28）**：
  - 新增 `src/services/sync/syncErrorRecovery.js`：
    - `classifySyncError(error)` -> `{ category, retryable, userMessage }`，覆盖
      `network | auth | permission | sessionExpired | clientReset | conflict | server | unknown`；
      判定优先级：Client Reset > HTTP 状态码（401 会话语义/403/409/408/429/5xx）> 结构化错误码与网络标记 > 消息关键字 > unknown（保守不可重试）
    - `computeBackoffDelay(attempt, { baseMs, maxMs, jitter, random })`：指数退避 + 上限 + 可选抖动
    - `createRetryController(...)`：返回 `{ run(fn), cancel(), cancelled, isCancelled() }`，
      取消可唤醒退避等待且不吞掉最后一次错误，不可重试错误短路
    - `createClientResetRecovery(...)`：Client Reset 前备份 Realm 文件，返回
      `{ backupPath, restore(), description }`，备份失败抛带原因的明确错误，绝不静默丢数据
    - 时间/休眠/文件系统/随机数全部可注入，零原生依赖
  - `src/services/sync/syncManager.js` 在 `syncAll`、`pullFromServer`、单条操作 catch 处分类并标注
    `error.syncCategory/syncRetryable/syncUserMessage`（不改变原有抛出行为）
  - 测试：`src/services/sync/__tests__/syncErrorRecovery.test.js`，`51 passed`
- **已完成（2026-09-29 续）真实接线**：
  - `syncManager.syncPendingOperations` 的单条操作已由 `_executeOperationWithRetry` 用 `createRetryController` 包裹
    （退避重试、耗尽后沿用既有失败标记语义、不可重试错误短路）
  - 新增 `cancelPendingRetries()`：可中止进行中的退避等待，取消不吞错、不算成功，剩余操作保持 pending
  - Client Reset 备份改为复用 `realmBackupService.backupRealmFile`（与 `realmConfig.onError` 的 ClientReset 回调同一实现），
    并加同一会话去重；备份失败显式抛错，不静默丢数据
  - `src/services/sync` 合计 `66 passed`
- **仍待完成**：
  - Realm Sync 启用后接入真实 Client Reset 回调链路（本仓库 realm 20.1.0 无 ClientResetError 导出，
    当前为「错误分类兜底备份 + `onError` 回调」双触发，跨触发点去重需改 `realmConfig.js`）
- **验收**：
  - 弱网/断网/切后台 200 次不崩溃
  - Sync 失败可自动恢复率 >= 95%

---

## 里程碑 3（字段级合并 Field-Level Merge）

> 任务映射：GAP-004 / GAP-005 / GAP-006（详见 `docs/DOC_GAP_TRACKER.md`）

### 3.1 冲突审计真正接线（SyncInfo/ConflictLog）✅ 已完成
- `EnhancedNoteService.updateNote` 已调用 `_detectMergeConflicts`，冲突时写入
  `SyncInfo(operation='conflict')`，字段含 `entity_id/entity_type/device_id/clientOpId/data(冲突摘要)`，
  写入失败降级为 warn 不阻断主流程。
- 证据：`src/services/notes/enhancedNoteService.js`、`src/services/notes/__tests__/enhancedNoteService.test.js`。

### 3.2 deviceId 稳定来源（不可依赖入参）✅ 已完成
- `src/services/app/deviceIdentityService.js`：首次生成并持久化，后续复用。
- create/update/offlineQueue/syncInfo 均从该服务取 deviceId。

### 3.3 幂等重放（OfflineQueue）策略 ✅ 已完成
- 离线队列写入统一携带 `clientOpId`；重放按 `clientOpId` 幂等去重
  （`_buildOfflineDedupKey` / `_getPendingDuplicateItems` / `_markDuplicatesAsSynced`）。
- 失败记录 `error + retry_count`，达到 `MAX_OFFLINE_RETRIES` 进入 `failed`。
- 证据：`src/services/offline/offlineSyncService.js`、`src/services/offline/__tests__/offlineSyncService.test.js`。

### 3.4 仍未闭环
- 真实 Mongo/远端 `/sync/notes/` 的端到端同步、双设备冲突与数据隔离仍需真实环境验收。

---

## 里程碑 4（500MB 大附件：模拟分片 + 断点续传 + 缓存/LRU + 非阻塞）

> 任务映射：GAP-007 / GAP-008（详见 `docs/DOC_GAP_TRACKER.md`）

### 4.1 现有附件链路缺口 ✅ 已完成（客户端侧）
- `FileUploader` -> `fileService.uploadFile` -> `chunkedUploadService` 链路完整
  （小文件直传 + 大文件分片、暂停/恢复/取消）。
- 证据：`src/components/FileUploader.js`、`src/services/files/fileService.js`、`src/services/files/chunkedUploadService.js`。

### 4.2 核心组件 ✅ 已落地（2026-09-28 补齐缓存/LRU）
- **UploadSession schema（Realm）** ✅：fileId/localPath/fileSize/chunkSize/uploadedBytes/status/error/retryCount/
  updatedAt/deviceId/clientOpId/noteId/attachmentId。
- **chunkedUploadService** ✅：切片读取（有界 1MB base64）、分片上传、断点恢复（服务端权威偏移）、
  失败指数退避重试、暂停/取消、完成前整文件 SHA-256 校验。
- **downloadCacheService + LRU** ✅（2026-09-28 增强）：
  - 新增 `src/services/files/cacheLruIndex.js`：与 Realm/RNFS 解耦的纯函数 LRU 索引
    （upsert/touch/remove/totalSize/selectEvictions/normalizeEntries）；淘汰顺序确定
    （lastAccessedAt 升序、同时间按 key 升序）；预算 = maxBytes - reserveBytes；
    protectedKeys（正在写入项）不淘汰；超额 incoming 只淘汰到清空，不会出现负数。
  - `downloadCacheService` 新增 `configure({ maxCacheSize, reserveRatio, chunkWriteThreshold, chunkWriteSize })`
    （默认 2GB / 预留 10% / 8MB 阈值 / 1MB 分段、分段上界 4MB）。
  - **完整性校验**：`saveToCache` 支持 `metadata.sha256` / `metadata.expectedSize`；
    校验失败抛 `CACHE_INTEGRITY_MISMATCH`、清理半成品且不写索引；
    `RNFS.hash` 不可用时安全降级为仅大小校验，不阻断主流程。
  - **分段写入**：大文件走 `RNFS.read + writeFile/appendFile` 有界分段，小文件保留 `copyFile` 快路径。
  - 新增 `getCacheStats() / removeFromCache(fileId) / clearCache()`；`_getCacheKey/_sanitizeExtension` 路径规则不变。
  - 测试：`src/services/files/__tests__/cacheLruIndex.test.js`（新增）、
    `src/services/files/__tests__/downloadCacheService.test.js`（扩展），合计 `34 passed`。
- **non-blocking I/O** ✅（有界）：分片/分段读写均按固定大小分批，单次读入内存有上界。
- **已完成（2026-09-29 续）调用方接线**：
  - 新增 `src/services/files/cacheSaveMetadata.js`：从文件/附件记录提取可得的 `sha256`（64 位 hex 归一化）与
    期望字节大小，取不到/非法一律不传，保持「可选校验」
  - `FileViewerScreen` 调用 `saveToCache` 时接入该 metadata（含本地 `stat` 大小用于配额）
  - 配额配置入口：`src/config/index.js` 新增 `CACHE_CONFIG`；`downloadCacheService` 新增 `resolveCacheDefaults` 与
    `setCacheQuota`，默认仍 2GB / 10% 预留
  - 安全加固：期望大小不再读取 `contentLength`（那是「正文字符数」，与字节数不等价，会误判为缓存损坏）
  - `src/services/files` + `src/screens/common` 合计 `56 passed`
- **仍待完成**：
  - 真实对象存储、客户端认证下载、断网恢复与 500MB 真机内存/吞吐验收仍未执行（需真机与后端）。

### 4.3 对服务端的最小依赖 ✅ 已具备
- 后端已提供 `init/chunk/complete/cancel/status/download`，支持单 `Range`（`206/416`）、
  逐分片与整文件 SHA-256 校验、`MAX_CHUNKED_ATTACHMENT_MB=500`。
- 证据：`backend/notes/tests/test_chunked_upload_contract.py` `15 passed`。

### 4.4 验收指标（必须量化，仍未产出）
- 500MB 上传：断网 3 次仍可恢复完成，成功率 >= 99%
- 下载/预览：内存峰值不超过基线 + 150MB（分机型）
- 缓存：可配置上限（如 2GB），触发 LRU 清理后占用不超过阈值（**代码已支持配额与预留，缺真机量化**）

---

## 性能专项（10 万条笔记）

> 任务映射：GAP-009（详见 `docs/DOC_GAP_TRACKER.md`）

### 5.1 Realm 查询与分页（避免全量 materialize）
- **已完成（2026-09-27）**：`src/models/utils/queryPagination.js` 分页前置到 `Results.slice`，
  15 个模型文件 40 处列表分页改造，`RealmService.objects()/find()`、`mindMapApi.getMindMaps()`、
  `notesApi.saveOfflineNote()` 同批改造；10 万条回归测试。
- **已完成（2026-09-27 续）**：JS 谓词过滤路径的有界窗口扫描
  （collectFilteredItems / filterPageInWindows / tryFilterSortPageInWindows），
  `KnowledgeGraph/InfiniteCanvas/MindMap.findSharedWithUser` 与 `AIChat.search` 已改造；
  `SearchIndex.vectorSearch` 经评估本身是惰性子集（`slice(0, 500)`），仅补注释与具名常量。
- **已完成（2026-09-28）列表字段裁剪 + 正文延迟加载**：
  - 新增 `src/models/utils/noteProjection.js`：`NOTE_SUMMARY_FIELDS` 轻量白名单（**不含 content**）、
    `toNoteSummary(note)`（只读白名单字段 + metadata，全程不访问 content；hasContent/contentLength
    由 metadata 派生，未知时为 null 而非误判；非枚举 loadContent() 惰性兜底）、
    `materializeNoteSummaries(results, { skip, limit })`（复用 materializePage，先取页再投影）、
    `loadNoteContent(realm, noteId)`（详情页按 id 单读正文）。
  - `src/models/Note.js`：抽出 `_queryUserResults` 共用过滤/排序；`findByUser` 契约不变；
    新增 `findByUserSummaries(realm, userId, options)`。
  - `src/services/offline/getNotes.js` 新增 `getNoteSummariesFromOfflineStorage({ skip, limit })`；
    `src/services/api/notesApi.js` 新增显式入口 `getAllNotesSummaries({ skip, limit })`。
  - 测试：`src/models/__tests__/noteProjection.test.js`（10 万条伪 Results 只物化一页、content getter 零访问）。
- **已完成（2026-09-29）列表 UI 接线 + 预览元数据 + 增量索引**：
  - 预览元数据：新增 `src/models/utils/notePreview.js`（`buildNotePreview` 剥离 markdown + 截断 80 字 +
    `contentLength/hasContent/hasPages/hasStrokeData`；`mergePreviewMetadata` 增量合并）；
    `notesApi` 的 `createNote/updateNote/saveOfflineNote/importNote` 落库前打标
  - summary 增强：`toNoteSummary` 增加 `previewText/hasPages/hasStrokeData`（只读 metadata，绝不触碰大字段），
    `NOTE_SUMMARY_FIELDS` 补齐 19 个卡片渲染需要的小标量字段（仍不含 content/pages/strokeData）
  - UI 切换：新增 `src/screens/common/noteItemProjection.js` 让卡片同时兼容「完整对象」与「summary」；
    HomeScreen 的 `loadNotesListPayload` 优先取 `getAllNotesSummaries`，异常/空数组自动回退 `getAllNotes`；
    需要正文的路径（导航参数、导出 TXT）改为按 id 延迟加载（`resolveItemContent` + `notesApi.getById`）；
    排序不再用 `content?.length` 兜底
  - 存量数据：新增 `src/services/notes/backfillNotePreviewMetadata.js`（分批、幂等、可注入、带统计），
    并在「我的 → 离线数据」提供「补齐列表预览元数据」入口
  - 自愈：检测到未打标时本次回退全量渲染（不回归），同时后台幂等回填一次，成功后自动重载切回轻量路径
    （`createPreviewSelfHealController`：in-flight 去重 + 会话级尝试上限 + 防循环 + 卸载取消）
  - 笔记增量索引：新增 `src/services/search/noteIndexService.js`（`upsertNoteIndex/removeNoteIndex` + Safe 版本），
    `notesApi` 的创建/更新/离线保存/删除已接入，不再只依赖手动「重建搜索索引」
- **已完成（2026-09-29 续）**：
  - **直写 Realm 入口全部打标**：`withPreviewMetadata` 抽为 `notePreview.js` 单一实现，
    20 处 `realm.create('Note')` 直写点（含 `updateRealm/writeRealm` 变量名与 dataService/syncService 遗漏点）全部接入（`RISK-LIST-UNTAGGED-001` 关闭）
  - **更新路径不再抹标**：新增守卫 `assignNoteWithPreviewMetadata(target, patch)`（metadata 增量合并 + 刷新预览标记），
    替换 8 处会携带 metadata 的 `Object.assign` 更新路径；根因是 `enhancedNoteService.saveToRealm` 更新分支
    用 `metadata:'{}'` 覆盖了打标结果（设备复验定位）
  - **列表分页 + Realm 侧排序**：`REALM_SORTABLE_FIELDS` 白名单下推；可下推排序首屏只取 1 页（50 条 summary），
    触底/按钮加载更多、去重、失败可重试、不静默截断；`title/type/size` 明确不分页并打印 reason
- **仍待完成**：
  - 10 万条基线：**首屏已产出**（模拟器 debug，10 万条 vs 7 条同区间，首屏恒只加载 50 条，见
    `src/tests/perf/README.md` 第 7 节）；**滚动 FPS 与 JS Heap 峰值仍未取得可信结论**（本机模拟器为
    swiftshader 软件渲染且宿主过载），需在真机 release 构建上按第 5 节重采
  - `updated_*` 分页后不再叠加 fileHistory 的「最近访问」权重（需把 `lastOpenedAt` 落库）
  - `notesApi.autoSaveNote` 走 `realm.create 'modified'`，预览可能偏旧（不抹标），未在本次扩大改动
- **验收**：
  - 首屏 P95、滚动 FPS、JS Heap 峰值达标（真机 10 万条基线仍未产出）

### 5.2 列表主链缺陷修复（2026-09-28，已在设备复验通过）
- **发现**：`getNotesFromOfflineStorage()` 用 `Array.isArray` 判定 Realm Results，
  导致真实设备上必然回落到「最近导入」分支并被静默截断到最多 20 条；
  且返回 Results（非 Array）会让 `notesSlice.fetchNotes` 的 `Array.isArray(action.payload.data)`
  判定失败，把 Results 包成 `[Results]` 后再被 `note.id || note._id` 过滤成空数组；
  同时查询缺少 `user_id` 隔离。
- **修复**：`isResultsLike`（length:number + slice:function，兼容真 Array）替代误判；
  查询下推 `is_deleted = false AND user_id == $0`；`data` 经 `materializePage` 返回**真 Array**；
  支持 `{ skip, limit }` 且未传时不静默截断；原有测试 mock 改为「类 Realm Results」以覆盖真实形态。
- **设备复验暴露的第二层缺陷（同轮修复）**：修复上述契约后，在平板尺寸 Android 14 模拟器上
  新建笔记并「保存」，应用提示「保存成功」，但**强制停止重启后首页仍为空**。
  用设备内临时诊断拿到决定性证据：`Note total = 3`，三条 `user_id` 全为 **null**，
  `filtered count = 0`（`userId = dev-account-001`）。
  - 根因 1：运行时 schema 是 `src/services/database/realmModels.js` 的 `user_id: 'string?'`（可空），
    而 `src/models/Note.js` 里声明的是非空 string——两者不一致；仅匹配空串不足以覆盖 null。
  - 根因 2：`src/screens/note/pagedNoteHelpers.js` 的 `buildPagedNoteRecord` 硬编码
    `user_id: 'current_user'` 哨兵，既不等于任何真实账号也不被读取侧识别。
  - 修复：读取谓词统一为 `(user_id == 当前用户 OR user_id == nil OR user_id == "")`
    （`getNotes.js` 与 `Note._queryUserResults/findDeleted/findArchived/findFavorites`）；
    `buildPagedNoteRecord` 去掉哨兵，owner 由调用方 `resolveLocalOwnerId()` 注入；
    写入侧（`notesApi.createNote/updateNote/saveOfflineNote`）在 owner 缺失/为空/null 时回填。
- **证据**：
  - 单测（先 RED 后 GREEN）：`src/services/offline/__tests__/getNotes.test.js`（25 条不截断、
    `Array.isArray(data)`、跨账号不可见、空串与 null owner 可见、10 万条只 slice 一页且 content 零访问）、
    `src/models/__tests__/noteProjection.test.js`、`src/services/api/__tests__/notesApi.test.js`、
    `src/screens/note/__tests__/pagedNoteHelpers.test.js`；
    修复前 `3 suites failed / 7 tests failed`，修复后全绿。
  - 设备：`emulator-5554` / Android 14 / 2560x1600；冷启动（清空 RN 缓存 bundle 后重启）
    日志 `从离线存储获取到笔记数量: 3`，首页渲染 `round67persist`、`round67listfix`、`round66no`
    三张卡片且不再出现空态；证据 `.local/android-evidence/round67_final_home.{xml,png}`、
    `round67_owner_diagnosis.log`。

---

## 建议的后续实施顺序（不偏离既定里程碑）
1. 为笔记列表补「正文预览字段」，把 HomeScreen 列表切到 `getAllNotesSummaries` + `loadNoteContent`
   （里程碑 5.1 的最后一段接线）。
2. 用 `createRetryController` 真实包裹同步单条操作重放；Realm Sync 启用后接入 Client Reset 回调。
3. 补齐 10 万条真机性能基线（首屏 P95 / FPS / JS Heap）与 500MB 附件真机量化（内存峰值、断网恢复、缓存配额）。
4. 最后完成 Realm App 控制台配置联调（2.1）与灰度策略。

## 2026-10-03 进展补充（第十一轮：六项风险按顺序收口 + 端到端验证边界）
- 按用户给定顺序完成六项：**RISK-FILE-002 → RISK-NAV-001/002 → RISK-SYNC-005 → RISK-VOICE-001 → RISK-DATA-001 → RISK-REL-002**。
- **RISK-FILE-002（P0，CLOSED）**：普通附件路径去掉 20MB/50MB 硬闸与一次性读取——`attachment_service.py` 提供
  `save_stream`/`open_attachment_stream`（有界分段），`attachment.py` 1MB 分块流式 + 单 Range（`206/416`），
  `nginx.conf` `client_max_body_size 512m`；`test_attachment_contract.py` 8 passed（含 AST 守卫）。
- **RISK-NAV-001/002（CLOSED）**：删除未渲染的 `MainNavigator.js` 与仅其引用的三个屏幕，在 `AppNavigator` 注册
  `NoteEditor/NoteList/TagNotes/FileViewer/VoiceSearch` 并新增 `NoteListScreen.js`；`navigationReachability.test.js` 3 passed；
  删除 `SkiaPagedCanvasScreenNative.js` 死代码 `safeToolbarProps`（区域 OCR overlay 恢复可达）。
- **RISK-SYNC-005（MITIGATING）**：Realm `OfflineQueue`/`SyncInfo` 统一为 `src/schemas/*` 单一来源，
  `SCHEMA_VERSION 20→21`（可选 `SyncInfo.completed_at`），`offlineSyncSchemaGuard.test.js` 7 passed。
  **仍需单独立项**：`apiClient.js`（AsyncStorage `offline_queue`，可达）与 `offlineSync.js`（`@zeroislenotes:offline_queue`，运行期不可达）两处非 Realm 遗留队列。
- **RISK-VOICE-001（MITIGATING）**：首页/提醒页语音入口接线并注册路由，补齐 `screen.voiceSearch`/`screen.voiceReminder` 等 testID；
  Android 录音/转写真机验收待补。
- **RISK-DATA-001（CLOSED）**：`dataIntegrityService.js` 补 markdown/code/card 规则；`dataRecoveryService.js` 无主笔记只补 owner、不软删除，
  `recoverFileFromBackup` 无字节返回 false；`multiTypeLegacyRecovery.test.js` 5 passed。
- **RISK-REL-002（CLOSED）**：lint `0 errors / 1204 → 306 warnings`：自动修复 73 条、一次性 `unused-imports` 插件删除 187 处死 import
  （工具用完即删、未新增依赖）、修复真实缺陷小尾（`no-return-assign`/`no-new`/12 处 `radix`/`no-useless-escape`/`no-control-regex`）、
  `.eslintrc.js` 对四条规则显式定策。
- **门禁**：前端 Jest **701 passed / 701**；`eslint .` **0 errors / 306 warnings**；后端 `98 passed / 3 skipped`。
- **设备验证边界（诚实记录）**：Android AVD `zeroisle_tablet` 冷启动成功（`2560x1600`）、应用可安装/启动；
  但宿主机负载极高（load average 100+），Metro 首次打包在 240s/900s 窗口内均未返回 bundle，
  **本轮未取得 Android 端到端 UI 证据**，记 `BLOCKED_BY_HOST_LOAD`，不宣称设备验收通过；iOS 模拟器已启动但本轮未重建取证。
- **后续顺序建议**：① 宿主机降载后重跑 Android/iOS 端到端与语音/区域 OCR 设备取证；
  ② 合并两处非 Realm 遗留队列；③ `no-unused-vars`/`no-shadow` 按文件收敛；④ 继续 `RISK-FILE-001` 的 500MB 真实存储吞吐。

## 2026-09-28 进展补充
- 里程碑 2.3：新增 `syncErrorRecovery.js`（错误分类 / 指数退避 / 可取消重试 / Client Reset 备份恢复），
  `syncManager` 最小接线；`51 passed`。真实 Client Reset 回调与单条操作重试接线待里程碑 2.1 解锁。
- 里程碑 4.2：补齐 `cacheLruIndex.js` 与 `downloadCacheService` 的可配置配额、预留余量、完整性校验、
  分段写入与统计/清理接口；`src/services/files` 合计 `34 passed`。
- 里程碑 5.1：新增列表字段裁剪（`noteProjection.js` + `Note.findByUserSummaries`）与
  `getAllNotesSummaries({ skip, limit })` 入口；`src/models` 合计 `62 passed`。
- 里程碑 5.2：修复 `getNotesFromOfflineStorage` 的 Results 契约缺陷（静默截断到 20 条、
  Redux 列表恒为空）并补 `user_id` 隔离；随后由设备复验继续暴露并修复了两层归属缺陷
  （空串 owner、null owner + `'current_user'` 哨兵）；`src/services/offline + src/services/api
  + src/models + src/screens/note` 定向合计 `117 passed`。
- 门禁：全量 Jest `57/57 suites、441/441 tests`（基线 54/332）退出码 0；
  `eslint .` 为 `0 errors / 1204 warnings`（基线 1205，无新增）退出码 0；
  `CI=1` 开发态 bundle 成功（37,482,043 bytes、48 assets）。
- 设备复验（已通过）：平板尺寸 Android 14 模拟器 `emulator-5554` / 2560x1600，
  冷启动命中 `screen.home`，`从离线存储获取到笔记数量: 3`，首页渲染三张笔记卡片；
  证据 `.local/android-evidence/round67_final_home.{xml,png}`。10 万条性能基线与 500MB 附件仍未产出。

## 2026-09-29 进展补充（规划项收口轮）
- 里程碑 2.3 真实接线：单条操作由 `createRetryController` 包裹、新增 `cancelPendingRetries()`；
  Client Reset 备份复用 `realmBackupService.backupRealmFile` 并加同会话去重；`src/services/sync` `66 passed`。
- 里程碑 4.2 完整性接线：`cacheSaveMetadata` + `FileViewerScreen` 传入可得 sha256/期望大小；
  `CACHE_CONFIG` + `resolveCacheDefaults/setCacheQuota`；不再把 `contentLength`（字符数）当字节数；
  `src/services/files + src/screens/common` `56 passed`。
- 里程碑 5.1 收口：预览元数据（`notePreview`）、summary 增强（`previewText/hasPages/hasStrokeData` +
  19 个卡片字段）、UI 切换（`getAllNotesSummaries` + 自动回退 + 正文按 id 延迟加载）、
  存量回填（`backfillNotePreviewMetadata` + 设置页入口）、未打标自愈（`createPreviewSelfHealController`）、
  笔记增量索引（`noteIndexService`）。
- 里程碑 5.1 验收门禁：新增 `src/tests/perf/listMaterializationBudget.test.js`（34 例），
  对 10 万条伪 Results 断言各列表入口「只物化一页」，并附基线表与真机量化步骤说明（`src/tests/perf/README.md`）。
- 风险收口：`RISK-SCHEMA-001` 已通过统一 `user_id` 可空声明解决（`src/models/Note.js` 与
  `src/services/database/realmModels.js` 一致，运行时本就是 `string?`，无需迁移）。
- 门禁：全量 Jest `68/68 suites、578/578 tests`（本轮起点 57/441）退出码 0；
  `eslint .` 为 `0 errors / 1204 warnings` 退出码 0；`CI=1` 开发态 bundle 成功（37,552,785 bytes、48 assets）。
- 设备复验（已通过，平板尺寸 Android 14 模拟器 `emulator-5554` / 2560x1600）：
  1. 自愈链路：`3/3 条笔记缺少预览元数据（未打标）` → 本次回退全量渲染（`从离线存储获取到笔记数量: 3`）
     → `[previewSelfHeal] 回填完成：更新 3 条，触发一次列表重载` → `使用轻量 summary 列表，条数: 3`（`source: 'summary'`）。
  2. 已打标后的冷启动直接走轻量路径，无未打标回退、无 LogBox 遮罩（`Console Warning` 命中数 0）。
  3. 从轻量列表点击笔记可正常进入 `screen.pagedCanvas` 并显示标题（验证正文延迟加载/按 id 打开路径）。
  证据 `.local/android-evidence/round68_*.{xml,png}`。
- 仍未闭环（需外部条件，非本机可完成）：Realm App/JWT/Flexible Sync 真实配置与双设备冲突、
  真实 Mongo/对象存储的 500MB 附件验收、10 万条真机首屏 P95/FPS/JS Heap 基线、Windows 平板真机复验。

## 2026-09-30 进展补充（第十轮：按顺序清完剩余风险，并连带修出 4 个后端缺陷）
- **按顺序实施的三项全部关闭**：
  ① `RISK-BE-007`（被同名包遮蔽的死代码 `notes/serializers.py`）：先证明「17 个被导入符号包里全部存在」，再删除；
     两个 OCR 序列化器经多重证据判定为废弃能力（无 model、`ocr_service.py` 已不存在、无路由/调用）。notes `67→73 passed`。
  ② `RISK-BE-009`（conflicts 计数语义）：定义为「**本地改动未被采纳**」——客户端胜 0 / 服务端胜 1 / ≤1s 0；
     `details` 新增 `diverged`/`conflict` 判别字段。sync `47→56 passed`。
  ③ `RISK-BE-012`（同名 UserProfile 双 schema）：统一为唯一 Document（轻量侧字段并入 canonical、旧路径改为转发），
     `gdpr_service` 改用真实字段查询。users `58→65 passed`。
- **三项带出的 4 个连带缺陷（本轮一并关闭）**：
  `RISK-BE-014` profile 序列化器用错基类 ⇒ `/profile` 必 500（改用 `DocumentSerializer` + 端到端 HTTP 用例）；
  `RISK-BE-015` 权限判定拿 MongoUser 与 Django User 比较 ⇒ **本人也 403**（统一身份口径 + 10 条权限矩阵用例）；
  `RISK-BE-016` DRF `get_object_or_404` 访问 mongoengine QuerySet 的 `model` ⇒ 非 owner 详情返回 500（覆写为 404）；
  `RISK-BE-017` 迁移脚本的模块发现会**永久污染 mongoengine 注册表**（按类名索引被 legacy 同名类覆盖）⇒
     多目录合并跑多出 3 个 error（脚本侧 `try/finally` 快照回填根治 + 测试侧双保险）。
- **量化结果**：后端四套件从 `notes 67 / users 58 / sync 47 / scripts 13` 变为 **`73 / 80 / 56 / 17`**；
  合并跑由 `140 passed + 3 errors` 变为 **`146 passed / 3 skipped / 0 error`**（与分别单跑一致）。
- 门禁：前端 `78/78 suites、686/686 tests`；`eslint .` `0 errors / 1204 warnings`；后端门禁 `21 passed / 2 skipped`。
## 2026-09-30 进展补充（第九轮：按优先级实施 + iOS/Android 平板双端实测）
- **iOS 首次真正可构建、可运行**：修复 **9 处**独立阻塞（详见 `RISK-IOS-BUILD-001`）——
  Podfile 重复 `React` 声明、部署目标需 ≥15.1、全局 `use_modular_headers!` 与 `ReactCommon` 冲突、
  `react-native-slider` 旧架构链接缺符号、pbxproj 路径错误、`AppDelegate.mm` 缺导入且类型非法、
  `react-native-permissions` 未配置 `setup_permissions`、权限头文件搜索路径、以及**客户端用了 v5 已移除的
  `PERMISSIONS.IOS.NOTIFICATIONS`**（JS 传 `null` 导致红屏）。现已在 iPad Pro 13-inch 模拟器渲染出完整首页。
- **Android 平板实测**：2560x1600 冷启动平板复验首页与提醒链路；`RISK-UI-REMINDER-001` 的 `state.reminder.actionBar`
  与两个 CTA 实测均在屏内。
- **按优先级实施的四项功能**：`RISK-BE-008`（静默连错库）、`RISK-UI-REMINDER-001`（提醒操作栏）、
  `RISK-SEARCH-001`/`RISK-BE-013`（向量搜索依赖）、`RISK-BE-010`/`RISK-BE-011`（弱口令与锁定重置）全部关闭。
- **顺带修掉的安全缺陷**：锁定判定把 naive 时间按 `Asia/Shanghai` 解释而存储为 UTC，8 小时错位导致
  「刚失败 5 次」判不出账户锁定。
- 门禁：前端 `78/78 suites、686/686 tests`；后端 notes `67/3skip`、users `58`、sync `47`、scripts `13`、门禁 `21/2`。
## 2026-09-29 进展补充（第八轮：后端四个套件全绿 + 标签 id 泄漏修复 + 迁移脚本加固）
- **后端测试网全面转绿**：`notes/tests` **67 passed / 3 skipped**、`users/tests` **44 passed / 4 skipped / 2 xfailed**、
  `sync/tests` **28 passed**、新增 `scripts/tests` **13 passed**；既有门禁 `21 passed / 2 skipped` 全程未回归。
  起点分别是「35 failed + 3 errors（跑不起来）」「19 failed + 5 errors」「9 failed」。
- **`RISK-BE-005` 升级为 P1 并关闭**：标签序列化把 mongoengine 的 `str(Tag)`（`"name (id)"`）直接返回，
  客户端 `tags.map(String)` 后**把 UUID 写进本地标签名**。已改为只返回纯名称 + 3 条契约用例；
  并修正了一处「按旧缺陷形态断言」的用例（它此前把 bug 当成契约锁定）。
- **`RISK-BE-003` 迁移工具加固后关闭**：①真实库唯一索引（`users.username`）会让原「先插后删」必 `E11000`，
  改为「备份→删旧→插新→删备份」，全程无重复、无需 drop 索引；②引用发现改为「AST 扫描 + 源码静态字段 ∪ 注册表」，
  同名类遮蔽（`notes.mongodb_models_legacy` 等）不再造成**静默半迁移**；③嵌入文档引用命中即拒绝 `--apply`。
- **sync 套件的 9 条全部是测试债**（`del _instance` 把类属性删掉、对着已删除的实例化 API 写），非实现缺陷；
  并顺带核实了一处**静默失效的 mock 目标**（`pymongo.MongoClient` 无效，应为 `sync.services.mongodb_service.MongoClient`）。
- **新登记 7 项风险**：其中 `RISK-BE-008`（`MONGO_DB→MONGO_DB_NAME` 改名且无回退，可能**静默连错库**）与
  `RISK-BE-010`/`RISK-BE-011`（弱密码名单可绕过、`reset_failed_attempts` 是 no-op）建议优先决策。
- 门禁：前端 `77/77 suites、680/680 tests`；Lint `0 errors / 1204 warnings`。
## 2026-09-29 进展补充（第七轮：后端回归网从「跑不起来」到 0 failed，并修出 4 个后端缺陷）
- **`backend/notes/tests` 恢复为可信回归网**：`35 failed + 3 errors（且多为「跑不起来」）→ **0 failed / 64 passed / 3 skipped**。
  过程链路：环境修复（`RISK-BE-002`）→ 用例对齐已删除 API → 修 `RISK-BE-003`（主键口径）→ 修分享过期 500 + 补 `word_count`。
  **价值在于「能跑」**：它此前掩盖了 4 个真实缺陷，现在全部暴露并被修复。
- **`RISK-BE-003` 关闭**：`users` 的 `binary=False` 是全仓库唯一一处口径分叉（其余模型都是 `binary=True`），
  导致所有「指向 User 的引用」反解失败 → 任何序列化 `user` 的响应 500。已对齐口径；
  同刻 A/B 归因：`binary=False` 时 20 failed / dereference 错误 73 行，`binary=True` 时 1 failed / **0 行**。
  另交付**幂等迁移脚本**（默认 dry-run、`--apply` 才写、`_id` 按「读→重插→删旧」改写、引用同改），
  5 条迁移测试全绿，并附上线步骤（备份→dry-run→apply→复核→回滚）。**未对任何真实库执行 apply**。
- **两个新缺陷已修**：①分享 `is_expired()` 的 naive/aware 比较 → `TypeError`，任何带 `expires_at` 的分享都会 500；
  ②`word_count` 被序列化器声明、被客户端消费，但文档没有该字段 → 接口从不返回；已补计算属性并把口径写成
  「非空白字符数（CJK/ASCII 均按字符计）」，附 6 组输入断言。
- **判定并记录**：他人私密笔记 PUT 返回 404 属**有意不泄露存在性**，已把用例改为 404 并新增「公开笔记 → 403」对照。
- **新登记**：`RISK-BE-005`（`NoteDetailSerializer.tags` 与列表接口结构不一致，P2）、
  `RISK-BE-006`（`backend/users/tests` 既有 19 failed / 5 errors，P2）。
- 门禁：前端 `77/77 suites、680/680 tests`；Lint `0 errors / 1204 warnings`；后端门禁 `21 passed / 2 skipped`。
## 2026-09-29 进展补充（第六轮：500MB 内存实证 + 后端测试可运行化，暴露两个生产缺陷）
- **500MB 附件客户端内存实证（新）**：设备实测 512MB 缓存分段写入，峰值增量 **≈88.6MB（512MB 的 ~17%）**，
  远低于「基线 + 150MB」验收线，且不随文件大小线性增长；`128 段 × 4MB`、写入 43.6s。
  仍不能证明：真机 release 峰值、真实 LRU 淘汰（512MB 未触发 2GB 配额）、端到端上传速率。
- **`RISK-BE-002` 关闭**：定位到 mongomock 4.3.0 吞掉 `uuidRepresentation` 且其文档校验未透传 `codec_options`，
  用测试专用垫片修掉（不影响生产/真实 Mongo），`backend/sync/tests` 前后一致。
- **`RISK-BE-004` 修复（生产缺陷）**：`realm_tag.py`/`realm_category.py` 原先把 **Django** `request.user`
  传进 mongoengine 引用（与已修好的 `realm_note.py` 不一致）→ 创建必 500。已抽取 `backend/common/mongo_user.py`
  统一解析并补用户隔离测试。
- **新登记 `RISK-BE-003`（P0，待决策）**：`users` 的 `UUIDField(binary=False)` 让主键落库为**字符串**，
  而 `ReferenceField` 写的是含 **UUID** 的 DBRef → **一切引用反解失败**，任何序列化 `user` 的响应都会 500。
  Lead 已 first-hand 复现，并验证「改 `dbref` 选项」两种配置都无效，因此只能改主键存储口径 + 数据迁移（破坏性变更），
  **未擅自修改**，需要产品决策。这正是「让 `backend/notes/tests` 能跑起来」的直接收益：它此前掩盖了 17 条真实失败。
- 后端现状：根目录门禁 `21 passed / 2 skipped` 未回归；`backend/notes/tests` 由「35 failed + 3 errors（跑不起来）」
  变为 `26 failed / 37 passed / 3 skipped`，剩余失败已逐条归类。
- 最近访问链路：补上「文件历史直达」入口（共 10 个入口）。
- 门禁：全量 Jest `77/77 suites、680/680 tests`；`eslint .` `0 errors / 1204 warnings`。
## 2026-09-29 进展补充（第五轮：开发清库隐患修复 + 迁移真机验证）
- **`RISK-DEV-WIPE-001` 关闭**：`realmConfig.js` 的 `deleteRealmIfMigrationNeeded` 改为「仅当显式常量开启」，
  开发构建与生产一致走迁移。设备端到端复验：v19 构建（`pm clear` 后）建立 100,000 条样本的 55MB 库 →
  部署 v20 构建（不清数据）→ 日志 `禁用 deleteRealmIfMigrationNeeded，保留数据并执行迁移`、
  列表渲染 `[PERF] 性能样本 #47/48/49`、幂等造数复查 `{created:0, skipped:100000}` ⇒ **零数据丢失**，
  且「wipe 关闭时仍能打开旧版本库」本身即证明迁移回调执行成功。
- **迁移可观测性**：`SCHEMA_VERSION` 抽为单一来源（此前启动日志把 20 写死，配置成 19 时也打印 20，
  会直接误导迁移排查）；迁移日志由 `console.info` 改为 `console.log`；打开后新增
  `diskSchemaVersion / configuredSchemaVersion / migrated` 回读日志。
- **最近访问链路收尾（WS-U）**：`last_opened_at` 正式并入 `NOTE_SUMMARY_FIELDS` 并删除旁路补标量
  （summary 键集 = 白名单 + 派生标记，不再漂移）；打开入口从 2 个扩到 9 个
  （首页列表、搜索结果、CardNote、Skia 分页画布、无限画布、NoteEditor、PDF、Markdown），
  并新增 `shouldMarkNoteOpened` 守卫：`createNew/isNew`、`temp_`/空 id、裸文件打开、自动保存与后台恢复都不写。
  未接入口（文件历史组件、Doc/PPT 查看器）已在报告说明原因。
- 门禁：全量 Jest `76/76 suites、675/675 tests`（本轮起点 662）；`eslint .` `0 errors / 1204 warnings`；
  后端根目录 pytest `21 passed / 2 skipped`、真实存储集成 `6 passed`、sync 路由契约 `4 passed`。
- 设备证据：`.local/android-evidence/` 本轮序列（v19 造数 → v20 迁移）以 logcat 为准，见开发记录。
## 2026-09-29 进展补充（第四轮：500MB 验证工具、访问时间落库、后端真实存储与测试环境治理）
- **500MB 附件（客户端可验证部分）**：新增 dev-only `cachePerfService`（有界分段生成 512MB 文件、
  调用 `saveToCache` 并每 2s 打印可采样的进度、配额淘汰纯逻辑校验、幂等清理）+ 设置页两个入口；
  性能样本类型改为 `note/card/canvas/paged_note`，消除「样本被当作文件打开」的误触
  （根因是 `type` 命中文件型分支，不是 `file_uri`）。
  真机上传速率与真实 LRU 淘汰仍需后端/多条目预置，属外部条件。
- **列表最后一个功能缺口关闭**：新增 `last_opened_at`（Note schema，运行时 + models 双份同步），
  `schemaVersion` 19→20，迁移分支**只记日志、不遍历全表**（单测断言迁移期 `objects()` 调用次数为 0）；
  打开笔记时单字段写入（不入同步队列，属设备本地语义）；`updated_desc/recent_*` 现在下推
  `[last_opened_at desc, updated_at desc]` 并**走分页**，不再为「最近访问」一次性取回全部 summary。
- **后端真实存储验证**：新增 `backend/notes/tests/test_chunked_upload_local_storage.py`（6 passed），
  用 Django `FileSystemStorage` 真实落盘/读盘验证分片拼装、8MB 真实文件、206/416 Range 与 `open_range` 契约
  （此前契约用例把 storage 全部 mock，真实磁盘 I/O 未被验证）。
- **后端测试环境治理**：修掉 `backend/sync/tests/test_sync_urls.py` 的失效路径（原指向不存在的
  `backend/urls.py`，且断言只认字面量 `include('sync.urls')`，URLconf 早已改为路由表 + 循环 include）
  → 该文件 4 passed；修掉 `backend/notes/tests/test_note_service.py` 传入 Note 文档不存在的 `type` 字段。
  仍受阻的部分已登记为 `RISK-BE-002`（pymongo4 + mongomock + mongoengine 的 UUID 编码不兼容，30 项失败）
  与需真实 Mongo 的 9 项失败。
- **新登记 `RISK-DEV-WIPE-001`**：开发构建 `deleteRealmIfMigrationNeeded` 启用，schema 变更会**清空本地库**；
  本轮 19→20 升级即清掉了 100,007 条性能样本，也使得「真机迁移验证」在 dev 构建下不可能完成。
- 门禁：全量 Jest `76/76 suites、662/662 tests`；`eslint .` `0 errors / 1204 warnings`。
## 2026-09-29 进展补充（第三轮：后端本机验收 + 10 万条基线 + 死路由修复）
- **后端在本机恢复验收**：Conda 环境 `ZeroIsle` 位于 `/opt/anaconda3/envs/ZeroIsle`（Django 4.2.20）。
  根目录 `python -X utf8 -m pytest -q -rs` → **21 passed / 2 skipped**（跳过项仍是登录/注册外部 HTTP）；
  定向 `backend/notes/tests/test_chunked_upload_contract.py` → **15 passed**；
  `backend/sync/tests/test_dev_sync_auth.py` → **2 passed**。
  即此前「本机无 Django/Conda 环境」的结论已不成立，后端回归在本机可复现。
- **10 万条基线（首屏）**：dev-only 造数工具落地（设置 → 离线数据 → 生成/清除性能测试数据），
  设备实测 100,007 条下首屏 10021–15912 ms（n=6，中位 ≈11471），与 7 条时的 10478–11278 ms 同区间，
  且首屏恒只加载 50 条 summary；滚动 FPS 因模拟器软件渲染不可用，仍需真机 release 复采。
- **修复死路由**：`OfflineData` 在 `SettingsNavigator` 注册但**没有任何入口导航到它**，
  本轮在「应用设置 → 数据」新增「离线数据」入口（并让 `SettingItem` 支持 `testID`），
  使离线模式/索引重建/性能造数等既有能力重新可达。
- **修复 TDZ 隐患**：`HomeScreen` 里 `useRef(sortOption)` 早于 `useState` 声明；Hermes 不强制 TDZ 所以设备未崩，
  但在 JSC/iOS 会直接 ReferenceError，已把两个 ref 移到 `sortOption` 之后（lint 未开该规则，故此前未被发现）。

## 2026-09-29 进展补充（第二轮：写路径彻底打标 + 列表分页）
- 直写入口打标：WS-O 处理 20 处 `realm.create('Note')`（含 `updateRealm/writeRealm` 与 dataService/syncService），
  `withPreviewMetadata` 收敛为 `notePreview.js` 单一实现。
- **设备复验抓到第二层真实缺陷**：新建笔记并保存后重启仍报 1 条未打标。设备内临时诊断打印原始 Realm 行：
  `metadata = "{}"`、`clientOpId = "op_..."`（来自 `enhancedNoteService`）——
  根因是 `saveToRealm` 的**更新分支** `Object.assign(existingNote, updateData)` 把 `metadata:'{}'` 覆盖上去。
  WS-Q 新增守卫 `assignNoteWithPreviewMetadata` 并替换 8 处更新路径。
- 列表分页 + Realm 侧排序（WS-P）：`REALM_SORTABLE_FIELDS` 白名单 + `resolveListSortPolicy` +
  触底/按钮加载更多（去重、失败可重试、不静默截断）；不可下推排序保持一次性全量并打印 reason。
- 门禁：全量 Jest `73/73 suites、623/623 tests` 退出码 0；`eslint .` `0 errors / 1204 warnings`；
  `CI=1` 开发态 bundle 成功（37,587,803 bytes、48 assets）。
- 设备终验（平板 Android 14 模拟器 `emulator-5554`）：
  1. 基线：`使用轻量 summary 首页，条数: 6`；
  2. UI 新建分页笔记 `guarded` → 保存 → 强停重启 → `使用轻量 summary 首页，条数: 7`，
     **无「未打标」回退、无自愈触发**（证明写路径已彻底打标）；
  3. 首页渲染 7 张卡片、无 LogBox 遮罩；证据 `.local/android-evidence/round69_guarded_home.{xml,png}`。
