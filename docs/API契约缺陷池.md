# API 契约缺陷池

> 目的：把"客户端调用了、但服务端不存在 / 前缀拼错 / 静默降级成功"的端点集中登记，
> 作为"功能真实可用"整改的缺陷池。所有结论都可由 `scripts/api_contract.py` 复现。

## 如何复现

```bash
export PATH=/opt/anaconda3/envs/ZeroIsle/bin:$PATH
python -X utf8 scripts/api_contract.py            # 人类可读报告
python -X utf8 scripts/api_contract.py --json     # 机器可读
python -X utf8 -m pytest -q backend/tests/test_api_contract.py   # 棘轮门禁
```

门禁采用**棘轮**：`backend/tests/api_contract_baseline.json` 记录当前已知缺陷；
新增不可达端点会让 `test_api_contract.py` 失败；修好后用 `--update-baseline` 收缩基线。

状态含义：`MISS` 服务端无此路由 / `DOUBLE` axios 前缀翻倍（`/api/v1/api/v1/...`） /
`SLASH` 只差尾斜杠 / `ROOT_ONLY` 命中 DRF router 根（返回链接字典，不是数据）。

## 根因（两条，必须先记住）

1. **两套端点表**：`src/config/api.js`（相对路径，配 `baseURL=${API_URL}/api/v1`）
   与 `src/constants/api.js`（历史绝对路径 `/api/v1/...`）。后者被 axios 拼成
   `/api/v1/api/v1/...`。消费者只有 `notesApi.js / searchApi.js / knowledgeGraphApi.js`。
2. **DRF 双段前缀**：后端把 `notes.urls` 挂在 `api/v1/notes/`，而 router 又注册了 `notes` 资源，
   所以笔记资源真实路径是 `/api/v1/notes/notes/`，不是 `/api/v1/notes/`。
   同理提醒是 `/api/v1/reminders/reminders/`。`/api/v1/notes/` 命中 router 根（ROOT_ONLY）。

## 本轮已修复（可回归验证）

| 项 | 之前 | 现在 |
|---|---|---|
| `src/constants/api.js` 全表 | 绝对 `/api/v1/...`，且缺 `SEARCH` 整块、缺 `KNOWLEDGE_GRAPH.{NODE_DETAIL,EDGE_DETAIL,ANALYZE,FIND_PATH,GENERATE_TAGS,RELATED_CONCEPTS}` → 调用处 `undefined` 崩溃 | 改为相对路径，补全所有被引用的键 |
| `notesApi.uploadImage` | `POST /api/v1/api/v1/notes/attachments` 404；离线假成功 | `POST /notes/attachments/` → `/api/v1/notes/attachments/` |
| `config/api.js NOTES` | `BASE /notes/`(ROOT_ONLY)、`/notes/{id}`、`/notes/stats`、`/notes/export|import` | `/notes/notes/`、`/notes/notes/{id}/`、`/notes/notes/statistics/`、`/notes/backups/export|import_backup/` |
| `config/api.js REMINDER` | 全部 `/reminder/...` 404（后端是 `/reminders/`） | 全部 `/reminders/...`；`cancel-occurrence→cancel`、`reschedule-occurrence→delay`；列表视图指向 mongo 路由 |
| `config/api.js SEARCH` | `BASE /search/`、`ADVANCED /search/advanced/` | `BASE /search/search/`（见下方"待后端"）、`ADVANCED /search/search/` |
| `config/api.js AI_ASSISTANT.USAGE` | `/ai-assistant/usage/` | `/ai-assistant/usage-records/` |
| `userApi` QQ/微信登录 | `/auth/qq/login/`、`/auth/wechat/login/` | `/auth/qq_login/`、`/auth/wechat_login/` |
| `syncService` 资料更新 | `PUT /users/profile/` | `PUT /auth/profile/` |
| `noteVersionApi` | `auto_save/compare/create_auto_save` 缺尾斜杠 | 补尾斜杠 |
| `documentConversionService` base64 | `/convert/base64/` | `/convert-base64/`（对齐后端） |
| `notesApi.test.js` | 断言了双前缀 `/api/v1/notes/attachments`（把 bug 当期望） | 断言相对契约 `/notes/attachments/` |

## 第二轮已修复（搜索 / 标签 / 文件 / 提醒）

| 项 | 修复 |
|---|---|
| 搜索 `searchApi` | `search/advanced` → `GET /search/search/query/`（后端 action 名 query）；`semanticSearch` 改 `POST /search/semantic/`；`textSearch` 参数包进 `options`；`voiceSearch` 字段 `audio→audio_base64`；`imageSearch` `image→image_base64`；`suggestions` 参数 `q→prefix`；`searchByTags` 无后端端点，降级为关键词查询。新增 `src/services/api/searchApi.test.js`（8 项）。 |
| `tagApi` | 路径 `/api/v1/tags/*` → `/notes/tags/*`；**在线时服务端错误不再被本地 adapter 吞掉**（仅在离线回退）；批量创建改为逐个 POST（后端无 batch）；搜索走 `/notes/tags/?search=`。新增 `src/services/api/tagApi.test.js`（4 项）。 |
| `fileApi` | 前缀已去 `/api/v1`；在线错误改为抛出（不再伪造 `success:true`）。注意：服务端只有 `files/upload/init|chunk|complete|cancel`，其余 list/detail 仍无路由（保留在基线）。 |
| 提醒 | `ENABLE/DISABLE` 指向存在的 `/reminders/mongo/reminders/{id}/...`；`MONGO.REOPEN` 指向 `/reminders/reminders/{id}/reopen/`。 |

契约门禁：不可达从 **139 → 29**（`DOUBLE`/`SLASH` 清零）。

## 待办（按模块，含 file:line 证据）

### 笔记
- **收藏** `NOTES.FAVORITE` → `/notes/notes/{id}/favorite/`：后端无 favorite action（`backend/notes/urls.py` 未注册）。**需后端补或下线入口**。
- **富文本图片上传离线假成功**：`src/services/api/notesApi.js:1272-1283` 网络错时 `return {success:true,url:localUri}`。
- **Word/PPT 导入**：`notesApi.js:524/650` POST `/api/v1/document-converter/convert/` **未带 `note_id`**（后端 `document_converter/views.py:109-110` 直接 400），且异步任务无 `pdf_base64` 而客户端读取它（`notesApi.js:543-556`）。
- **版本历史/对比/恢复**：`noteVersionApi.js` 路径正确，但服务端按**服务端笔记 id** 查（`version.py:63`），而当前笔记只在本地 Realm、从未上行 → 404。需先打通笔记上行同步。
- **标签 `tagApi`**：已修复路径与在线错误抛出口径（见上）；`/notes/tags/` 的 `search` 依赖后端 SearchFilter 支持。
- **`fileApi`**：多数路由服务端不存在（只有 `files/upload/init|chunk|complete|cancel`），且同样 catch 后本地兜底成功（`fileApi.js:33-45` 等）。
- **笔记分享** `noteShareApi.js`：`/api/notes/...` 前缀、字段（`note_id/access_type`）与后端（`note/share_type`）都不符；`NoteShareDialog` 组件未被任何页面渲染。
- **分类统计/批量删/移动/合并**：`categoryApi.js:169/193/216/242` 调用的 action 后端不存在（`realm_category.py` 只有 list/tree/detail/notes）。
- **小文件 Firebase 上传**：`src/services/files/fileService.js:9` import 了不存在的 `../firebase/firebaseStorage`。
- `recognizeHandwriting` 明确未实现：`notesApi.js:1250-1252` 直接 throw。

### 搜索（大部分已修复，见上）
- `SEARCH.BASE` 目标 `/search/search/` 目前 404：`SearchViewSet` 无 `list`，DRF 未生成集合路由；真实可用的是 legacy `/search/text|voice|image|knowledge-graph/`（POST）与 `/search/semantic/`。
- `SEARCH.TAGS` 后端无 tags 搜索端点。
- `searchApi.search()/advancedSearch()` 用 **GET**，而 `/search/text/` 是 POST，方法不匹配。

### 提醒（enable/disable/reopen 已修复）
- 仍存在 Django-model 与 Mongo 两套 ViewSet 混用，后续需统一为单一 ViewSet。

### 其他（后续大功能轮）
- AI 文本：`src/services/ai/textAnalysis.js` 调 `/ai/text/{classify,entities,keywords,sentiment,summary}`、`translationService.js` 调 `/ai/translate`、`/ai/detect-language`，后端实为 `/ai-assistant/...`。
- 社区：`/community/activity/`、`/community/users/{id}/posts/`、`/community/users/recommended/`、`/notes/{id}/share/` 均无路由。
- 代码编辑：`/code/languages/`、`/code/snippets/from-note/{id}/` 无路由。
- 语音：`/notes/{noteId}/append/`、`/voice-recognition/transcriptions/{id}/create-note/` 无路由。
- 同步：`/sync/status/` 无路由。

## 判定口径（写死，避免再自欺）

一个功能算"真实可用"必须同时满足：
1. 客户端实际发出的 URL 能在服务端 `resolve`；
2. 成功走真实响应，失败有可见错误态（**禁止 catch 后伪造成功**）；
3. 单测断言真实契约（不是实现细节字符串）；
4. 离线/异常路径不静默吞错。

## 第三轮已修复（同步状态 / 笔记收藏 / AI 端点）

| 项 | 修复 |
|---|---|
| 同步 | 后端新增 `GET /api/v1/sync/status/`（`SyncStatusView`）+ 测试；并同步更新 `test_sync_urls.py` 的路由数断言 |
| 笔记收藏 | `RealmNoteViewSet.favorite`（模型已有 `is_favorite`）→ `POST /api/v1/notes/notes/{id}/favorite/` + 3 用例 |
| AI 文本/翻译 | `translate`→`/ai-assistant/translate/`、`summary`→`/ai-assistant/summarize/`、`sentiment`→`/ai-assistant/analyze-sentiment/`、`keywords/classify`→`/ai-assistant/process/`（`tool` 参数），body 字段按后端对齐；`detect-language`/`entities` 后端缺 → 显式抛错 |
| 测试 | 新增 `translationService.contract.test.js`、`textAnalysis.contract.test.js`；修正 `apiClientBindings.test.js` 里对旧伪端点的断言 |

契约门禁：不可达 **29 → 20**（`miss` 19 + `root_only` 1；`double`/`slash` 仍为 0）。

## 第四轮已修复（社区 / 代码 / 语音）

| 项 | 处置 |
|---|---|
| `communityApi.getUserPosts` | 映射到 `GET /community/posts/?user=<id>`（后端 get_queryset 支持 user 过滤），并修正返回双重解包 |
| `communityApi.getRecommendedUsers / getActivityStream / shareNoteToCommunity` | 后端缺等价路由 → 显式抛错（不映射到语义不同的 personal_activity） |
| `codeApi.getSupportedLanguages / createSnippetFromNote` | 后端缺路由 → 显式抛错 |
| `voiceApi.saveTranscribedTextToNote / createNoteFromTranscription` | 后端缺路由（笔记更新为整篇覆盖，直接 PATCH 会丢内容）→ 显式抛错 |
| `config/api.js` | 删除无用且会误报的 `COMMUNITY.ACTIVITY` 常量 |
| 测试 | 新增 `communityApi.test.js / codeApi.test.js / voiceApi.test.js`（10 用例） |

契约门禁：不可达 **20 → 12**。

## 第五轮已修复（认证 / 文件 / 上传 / 版本 / 分享 / 文档导入）

| 项 | 处置 |
|---|---|
| 认证 4 条 | 删除不存在的 `VERIFY_EMAIL` / `VERIFY_RESET_CODE` / `UNBIND_{QQ,WECHAT}`；`verifyResetCode` 显式抛错（重置码随 `POST /auth/password/reset/` 一次性校验）；解绑改 `DELETE /auth/third-party/{id}/unbind/`，无 bindingId 时抛错 |
| `fileApi` | 无运行时消费者（仅 `src/services/api/index.js` 再导出）→ 改为 DEPRECATED 桩，方法一律 reject 并指向 `src/services/files/chunkedUploadService.js` |
| `uploadService` / `UploadButton` | 无任何页面渲染 → 废弃桩，移除 `/upload` 与 `/{collection}/{id}/upload` 两个不存在路径 |
| 版本历史 | `noteVersionApi` 把本地笔记 id 经 `toServerNoteId` 映射为服务端 UUID；compare/restore 的版本自身 id 不映射 |
| 分享 | `noteShareApi` 改走真实 `/notes/shares/`：list `?note_id=`、create `{note, share_type, ...}`、`revoke/`；`reset-link`/`share-stats`/`access-logs` 后端不存在 → 显式 reject |
| Word/PPT 导入 | 先本地落库 + `pushNoteSafe` 上行取 server id，`FormData` 带 `file` + `note_id` POST `/document-converter/convert/`；按 202 返回的 `task_id`/`status_url` 轮询，完成后用 `pdf_url` 下载；不再读取不存在的 `pdf_base64` |
| 测试 | 新增 `noteVersionApi.test.js`、`noteShareApi.test.js`、`fileApi.test.js`、`uploadService.deprecated.test.js`、`authMissingCapabilities.test.js`、`notesApi.importUplink.test.js` |

契约门禁：不可达 **12 → 0**（仅余 1 条基线内 `ROOT_ONLY /ai-assistant/`，是 `BASE + 'analyze-image/'` 组合前缀的误报）。

## 第六轮已修复（运行时真实入口）

前五轮保证"路径能 resolve"，但页面里仍有绕开 API 层、直接消费旧返回结构的入口，实际功能失效：

| 项 | 处置 |
|---|---|
| `PDFViewerNative` 文档转换 | 新增 `src/services/document/documentConversionClient.js` 真实链路（multipart `file`+`note_id` → 202 `task_id/status_url` → 轮询 → `pdf_url` 下载到 `RNFS.DocumentDirectoryPath`）。`documentConversionService.convertToPDFNonBlocking` 改返回 `pdfPath`，并负责「本地笔记落库 → `pushNoteSafe` 上行 → 取 server id」；查看器删除 `pdfBase64` + base64 落盘分支 |
| `nonBlockingPPTProcessor` PPT 导入 | 删除 `success:true + isOffline:true` 伪成功；改为真实 落库 → 上行 → convert → 轮询 → 下载 → 回写 `pdfPath`；只写 Realm 白名单字段，转换状态放 `metadata`；离线/失败一律 `onError` |
| `HomeScreen` PPT 失败提示 | 由「已保存，需要网络」改为「需要联网，本次未导入任何文件」，避免误导 |
| `knowledgeGraphAdapter` | 7 处裸相对 `fetch('/api/knowledge-graph/...')` 改为 `${API_URL}/api/v1/knowledge-graph/...`（RN fetch 不支持相对路径），知识图谱构建/建议边的接受与忽略恢复可用 |
| 测试 | 新增 `knowledgeGraphAdapter.urls.test.js`(3)、`documentConversionClient.test.js`(5)、重写 `documentConversionService.test.js`(6)、`nonBlockingPPTProcessor.test.js`(6) |

全量 Jest：**118 套件 / 1086 用例通过**；契约门禁仍为 `miss=0`。

## 第七轮已修复（第二套假同步）

`src/services/sync/syncManager.js` 与已废弃的 `src/services/notes/syncService.js` 同类：把 `mongoDBService`（实为本地 Realm 适配器 `src/services/database/mongoDBAdapter.js`）当远端，`syncNotes`/`pullFromServer` 从不发 HTTP，却把本地记录标记 `is_synced=true` 并返回成功；`src/` 内除 `src/services/sync/index.js` 桶导出外无消费者。

| 项 | 处置 |
|---|---|
| `syncManager` | 改为兼容层：`syncAll`/`syncNotes`/`syncTags`/`syncCategories`/`syncSettings` 委托 `syncService.sync()`；`pullFromServer` → `syncService.pullChanges()`；`syncPendingOperations` → `syncService.processOfflineQueue()`；删除 `mongoDBService`/`withPreviewMetadata` 依赖与“本地即远端”的 `_upsertCollectionItems`，保留导出与 `_classifyAndLogError` 接线 |
| 失败语义 | 离线/远端失败原样抛出，不再返回假的 `true` |
| 测试 | 删除已失效的 `syncManagerRetry.test.js`，新增 `syncManagerDelegation.test.js`（7 用例：委托、按集合统一委托、废弃接口不崩、失败向上抛） |

全量 Jest：**119 套件 / 1090 用例通过**（与下行同步提交同一基线）。


## 第八轮已修复（图片/小文件上传假成功）

| 项 | 处置 |
|---|---|
| `notesApi.uploadImage` | 后端 `attachment` 视图按**服务端笔记 UUID** 查笔记；改为先取 `metadata.server_id`，没有则 `pushNoteSafe` 上行；FormData 的 `note` 字段发送服务端 UUID。在线失败/离线一律抛可见错误，删除 `{success:true,isOffline:true}` 伪装 |
| `fileService.uploadFile` | 删除对不存在的 `../firebase/firebaseStorage` 的 import；≤5MB 小文件与 >5MB 大文件统一走服务端分片上传 `_chunkedUpload`，失败抛 `UploadError`（`status/code/isNetworkError`） |
| `uploadFileToFirebase` | 保留旧名作为兼容别名：`RNFS.stat` 取真实大小后委托分片上传，返回 `remoteUrl/url` |
| `downloadFileFromFirebase` | 仅接受 `http(s)` 地址，经 `RNFS.downloadFile` 下载；其余地址抛 `DownloadError` |
| 测试 | `notesApi.test.js` 改为断言服务端 UUID 与离线 reject；新增 `src/services/files/__tests__/fileService.test.js`（4 用例：小文件走服务端/失败抛错/兼容别名/非法下载地址） |

全量 Jest：**120 套件 / 1094 用例通过**；契约 `miss=0`。


## 第九轮已修复（分类扩展动作 / 搜索标签 / 分析错误态）

| 项 | 处置 |
|---|---|
| 分类 4 个 action | `backend/notes/views/realm_category.py` 新增 `statistics`（笔记/收藏/子分类计数）、`batch_delete`（空分类删除，有笔记/子分类的跳过并带原因）、`move_notes`（只移动当前用户笔记）、`merge`（迁移笔记与子分类后软删除源分类）；新增 `backend/notes/tests/test_realm_category_actions.py`（7 用例，含用户隔离） |
| 搜索筛选标签 | `src/components/search/SearchFilters.js` 删除 8 个硬编码标签，改为 `tagApi.getTags({page_size:100})` 并归一化 `array / {results} / {data}`；在线失败显示可见错误文案，离线由 tagApi 回退本地 adapter |
| 分析页错误态 | `src/screens/personal_activity/AnalyticsScreen.js` catch 不再只 `console.error`，新增可见错误条 + 重试按钮（`state.analytics.error` / `action.analytics.retry`） |

测试：`backend/notes/tests` **93 passed, 3 skipped**；Jest **120 套件 / 1095 用例**；契约 `miss=0`。

## 第十轮已修复（笔记分享入口）

- `NoteShareDialog` 此前只被 `src/components/common/index.js` 导出，没有任何页面渲染；现挂载到 `src/screens/note/NoteEditorScreen.js` 顶栏分享按钮（`action.noteEditor.tool.share`）。
- 修复对话框与 `apiClient` 的返回约定不一致：`getNoteShares` 直接返回数组、`createNoteShare` 直接返回分享对象，组件原先读 `response.data` 会得到 `undefined`；现兼容两种形态，并把 `share_type` 归一为界面使用的 `access_type`。
- `NoteShareDialog` 不再从组件桶 `./` 反向 import `Button`/`Toast`，避免与 `components/common/index.js` 形成循环依赖（曾导致 `NoteEditorScreen` 渲染时 `NoteShareDialog` 为 undefined）。

## 第十一轮已修复（占位身份 / 重复分析页错误态）

- `src/screens/note/CardNoteScreen.js` 卡片分享预览的作者昵称/头像改为跟随登录用户（`state.auth.user`），不再固定「用户」+ `via.placeholder`。
- `src/screens/analytics/AnalyticsScreen.js`（`PersonalActivityAnalytics` 路由的另一实现）catch 不再只 `console.error`，补可见错误条与重试（`state.analytics.error` / `action.analytics.retry`），与 `personal_activity/AnalyticsScreen.js` 口径一致。

## 第十二轮已修复（Realm metadata 类型不一致导致同步身份丢失）

- 运行时 schema `src/services/database/realmModels.js:45` 规定 `Note.metadata: 'string?'`（JSON 字符串），但 `noteUplink` / `notePull` / `notesApi` 一直按对象读写：
  - 读 `note.metadata.server_id` 永远是 `undefined`；
  - 回写 `target.metadata = {...}` 把对象写进字符串字段，Realm 抛错（被 catch 吞掉），导致 `server_id` 与 `is_synced` 永远不落库、下行按 `server_id` 也匹配不到本地笔记。
- 新增 `src/utils/noteMetadata.js`（`parseNoteMetadata` / `serializeNoteMetadata` / `getNoteServerId`），上行、下行、图片上传与删除全部改用该工具；新增 5 个工具单测，并更新同步测试断言为解析 JSON 字符串。

> 门禁盲区：`scripts/api_contract.py` 只解析字符串字面量与 `API_ENDPOINTS` 常量，模板拼接（如 `${CATEGORIES}${id}/statistics/`）不会进入统计；分类动作就是这样漏掉的，新增动态 URL 时需人工核对 `django.urls.resolve`。


## 当前基线（0 miss + 1 root_only）

- `miss` / `double` / `slash` 均为 **0**；`root_only` 只剩 `/ai-assistant/`（组合前缀，非真实调用）。
- 后端确实没有的能力（分享统计/重置链接/访问日志、独立验证码校验、推荐用户/动态流等）已在客户端**显式抛错**，不再硬编假路径；是否补后端需产品决策。
- `fileApi` / `uploadService` 为废弃桩，保留导出避免破坏既有 import。
- Word/PPT 导入依赖笔记已上行（`noteUplink.pushNoteSafe`）；历史本地笔记需首次上行时生成 `server_id`。

> 结账口径：`python -X utf8 scripts/api_contract.py` 的 `miss+double+slash` 必须为 0，`root_only` 只允许 `AI_ASSISTANT.BASE` 这一条误报。
> 新增真实端点后运行 `--update-baseline` 收缩。

## 第十三轮已修复（知识库模块挂载与真实可用）

背景：知识库 UI（`KnowledgeBaseListScreen` / `ContentTab` / `AnalysisTab`）早已接入导航，但后端 app 未注册、前端调用会先抛 `networkErrorService.handleSuccess is not a function`，整个模块不可用。

- **契约门禁** `scripts/api_contract.py`：新增模板调用扫描（`TEMPLATE_CALL_RE`）与常量/文件内常量展开（`_endpoint_table` / `_file_constants` / `_expand_template`），模板拼接 URL 不再漏检；同时修复 `annotationApi` / `drawingPathApi` / `canvasApi`（`/batch/`→`bulk_create|bulk_update|bulk_delete/`）/ `reminderApi`（`calendar-integration/`）等真实路径。
- **后端挂载**：`backend/backend/settings/base.py` 注册 `knowledge_base`；`backend/backend/urls.py` 挂载其 urls；`backend/knowledge_base/mongodb_models.py` 修正 `KnowledgeBaseMember` 必须在 `KnowledgeBase` 之前定义（否则 EmbeddedDocument 未注册）；`backend/ai_assistant/services/assistant_service.py` 补齐缺失的 `AIAssistantService`。
- **知识库视图**：`KnowledgeBaseViewSet` 原 `get_queryset` 用 Django User 直接过滤 mongoengine ReferenceField、`get_object_or_404` 在 mongoengine QuerySet 上无 `.model`、`DjangoFilterBackend` 同样依赖 `.model`，且 `IsOwnerOrReadOnly` 用 `owner == request.user` 恒不成立。现统一通过 `resolve_mongo_user()` 解析 MongoUser，重写 `get_object()`、权限类 `IsKnowledgeBaseOwnerOrReadOnly` 与 `perform_create/destroy`；移除 `DjangoFilterBackend`。
- **新增真实动作**：`GET /knowledge-bases/{id}/analysis/`（由节点/边真实连接数推导 `densityScore` / `knowledgeGaps` / `keyNodes`，不调用外部 AI、不造假分数）、`GET|POST /knowledge-bases/{id}/nodes/`、`PUT|PATCH /knowledge-bases/{id}/nodes/{node_id}/`（按 `properties.knowledge_base_id` 归属）。
- **客户端** `src/services/api/knowledgeBaseApi.js`：移除不存在的 `networkErrorService.handleSuccess/handleError`，改为统一 `toSuccess` / `toFailure`（兼容 axios response、分页 `{results}`、后端 `{success,data}`）；所有路径补尾斜杠。新增 `src/services/api/__tests__/knowledgeBaseApi.test.js`（4 用例）。
- 新增 `backend/knowledge_base/tests/test_nodes_and_analysis.py`（6 用例：创建/列表/更新节点、分析输出、用户隔离、知识库创建+分页列表）。

测试：`backend/notes/tests + backend/knowledge_base/tests` **98 passed, 3 skipped**；契约 `total=300 ok=299 miss=0 double=0 slash=0 root_only=1`。

## 第十四轮已修复（groupApi 响应解包）

- 现象：`src/services/api/groupApi.js`（456 行）所有方法都返回 `data: response.data`，但 `apiClient` 响应拦截器已把常见响应解包为 payload。于是 `getUserGroups()` 拿到 `undefined`（`response.data || []` → 空数组），群组列表、详情、成员、邀请、屏幕共享等全部拿不到数据。
- 修复：新增 `unwrapResponse(response)`（有 `data` 键才取内层，否则原样返回），全部 20 处 `response.data` 改为 `unwrapResponse(response)`，兼容裸数组、裸对象、axios response 与 `{success,data}` envelope。
- 新增 `src/services/api/__tests__/groupApi.test.js`（5 用例：裸数组、裸对象、axios response、`{success,data}` 成员列表、删除无 data）。
- 消费者链：`src/redux/slices/groupsSlice.js` 的 `fetchGroups` / `fetchGroupDetail` / `createGroup` / `updateGroup` / `generateJoinCode` / `joinGroupByCode` 均读 `response.data`，此前同样拿到 `undefined`；`GroupList` / `CreateGroup` / `JoinGroup` / `ScreenShare` 等真实页面已接线。

测试：全量 Jest **123 套件 / 1110 用例通过**；契约 `total=300 ok=299 miss=0 double=0 slash=0 root_only=1`。

### 第十四轮扩展：统一响应解包工具

- 新增 `src/services/api/unwrapResponse.js`：用 `config` + 数字 `status` 识别真正的 axios response（仅 `{code,message,data}` 包装时拦截器才会返回它），其余裸数组/裸对象原样返回；避免业务代码一律 `.data` 或一律当作 payload。
- 迁移模块：`groupApi`、`categoryApi`、`reminderApi`、`autoClassificationApi`、`notificationApi`、`annotationApi`、`drawingPathApi`、`canvasApi`、`voiceApi`、`knowledgeGraphApi`、`aiAssistantApi`、`codeApi`、`userApi`、`authApi`。这些模块此前对 DRF 裸响应（`GroupViewSet.list`、`ReminderViewSet.list`、`auto_classify_note`、`UserLoginView.create` 等）统一取 `response.data`，实际拿到 `undefined`：群组列表为空、提醒列表/导出为空、语音转写字段为空、注册接口报“服务器返回数据格式错误”。
- `voiceApi.test.js` 的 mock 从错误的 axios 形态改为拦截器真实返回的裸 payload；新增 `src/services/api/__tests__/unwrapResponse.test.js`（4 用例）与 `groupApi.test.js`（5 用例）。
- 错误分支 `error.response.data` 保持不动（那是真实 axios 错误响应）。

测试：全量 Jest **124 套件 / 1114 用例通过**；ESLint 0 error；契约 `total=300 ok=299 miss=0 double=0 slash=0 root_only=1`。

### 第十四轮补充：搜索与社区返回

- `src/services/api/searchApi.js`：`/search/search/query/` 返回 DRF 裸结果对象，原先 11 处 `response.data` 全部拿 `undefined`；统一改为 `unwrapResponse(response)`，基础/高级/语义/文本/语音/图片搜索与建议、历史现在能返回真实数据。
- `src/services/api/communityApi.js`：通知列表、单条已读、全部已读 3 处同样修正；帖子列表原本已直接返回 `response`，保持一致。
- 全仓 `src/services` 中成功分支的 `data: response.data` 已清零（仅 `utils.handleApiResponse` 保留，用于显式处理 axios 响应对象）。

测试：全量 Jest **124 套件 / 1114 用例通过**；契约 `total=300 ok=299 miss=0 double=0 slash=0 root_only=1`。

## 第十五轮已修复（笔记分享统计 / 访问日志 / 重置链接）

- **后端** `backend/notes/views/share.py` 新增三个真实 action（此前客户端只能显式 reject）：
  - `GET /notes/shares/{id}/stats/`：返回 `view_count` / `max_view_count` / `remaining_views` / `unique_visitors` / `access_log_count` / `last_accessed_at` / `is_active` / `is_expired` / `is_view_limit_reached`。
  - `GET /notes/shares/{id}/access-logs/?page=&page_size=`：按时间倒序分页返回访问日志（`timestamp` / `ip` / `user_agent`）。
  - `POST /notes/shares/{id}/reset-link/`：为 `share_type='link'` 的分享重新生成 `share_code`；非链接分享返回 400。
- 统计与重置逻辑放在 `backend/notes/services/share_service.py`：`get_share_stats`、`get_access_logs`、`reset_share_link`，便于不经过 HTTP 测试。
- **客户端** `src/services/api/noteShareApi.js`：`resetShareLink` / `getNoteShareStats` / `getShareAccessLogs` 从“后端暂不支持”改为真实调用；`NoteShareDialog` 现有“重置链接”按钮因此真正生效。
- 新增 `backend/notes/tests/test_share_actions.py`（4 用例：统计、日志倒序分页、重置分享码、非链接拒绝）；更新 `src/services/api/noteShareApi.test.js` 三条断言。

测试：`backend/notes/tests` **97 passed, 3 skipped**；`noteShareApi.test.js` 10 passed；契约 `total=303 ok=302 miss=0 double=0 slash=0 root_only=1`。

## 第十六轮已修复（首页 PDF 导入不再静默降级）

- 现象：`src/screens/common/HomeScreen.js` 的 PDF 导入在 `notesApi.importNote` 失败后无条件转为“本地导入”并提示“成功”，在线 404/500 也被伪装成导入成功。
- 修复：失败时先判断 `networkService.isOnline()`；在线直接弹出真实错误并终止，只有离线才允许本地保存，且提示改为“已离线保存 / 联网后可手动同步”。
- 新增 `backend/notes/tests/test_share_urls.py`（3 用例）确认 `stats` / `access-logs` / `reset-link` 已被 router 注册，避免再次出现“action 写了但路由没挂上”。
- 验证：`src/screens/common/__tests__` 6 套件 / 44 用例通过；ESLint 0 error。

## 第十七轮（notes 路由静默漏挂）

- `backend/notes/urls.py` 的 `from .views import (...)` 在 `NotificationViewSet` 处抛 `ImportError`（`notes/views/notification.py` 导入不存在的 `notes.mongodb_models.Notification`），随后 `except ImportError: pass` 让 `shares` 之前的名字虽有绑定、`whisper-*` 等后续名字全部丢失；第二个 `try` 又在 `HandwritingViewSet`（该类已不存在）处 `NameError`，导致 `whisper-models` / `whisper-training-data` 从未注册。
- 改为按子模块直接导入真实存在的视图集，去掉两个静默 `try/except`；同时移除已无实现类的 `handwriting` 路由。
- 新增 `backend/notes/tests/test_note_routes.py`（4 用例）断言 shares/attachments/reminders/whisper-* 均已注册；`backend/notes/tests` 104 passed, 3 skipped。

## 第十八轮已修复（公开分享读取与所有者权限）

- 现象一：`NoteShareViewSet` 把 DRF 的 Django `request.user` 直接传给按 MongoEngine `MongoUser` 比较的 `ShareService`，真实用户创建/列表/统计分享必然 404（创建时 `Note.objects.get(user=request.user)` 永远查不到）。
- 现象二：匿名 `GET /notes/shares/by_code/?code=` 与 `POST /notes/shares/{id}/verify_password/` 只返回分享设置，没有正文；客户端/公开页即使校验通过也拿不到笔记内容。
- 修复：
  - 视图统一改用 `common.mongo_user.get_mongo_user(request)`；`list/shared_with_me/my_shares` 解析失败返回 401，不再伪装空列表或 500。
  - 两个匿名接口在通过密码/过期/次数校验后返回 `note_detail: {id,title,content,note_type,updated_at}`；密码未通过、笔记删除/加密、过期/超次数不返回正文。
  - 客户端 `noteShareApi` 新增 `getShareByCode` / `verifySharePassword`，契约解析器已识别两个路径（`total=337 ok=336 miss=0 root_only=1`）。
- 新增 `backend/notes/tests/test_share_public_access.py` 15 用例（真实 Django 用户、越权、匿名正文与计次、密码正确/错误/缺字段、过期、撤销、次数上限、删除、加密）；前端新增 `sharePreparation` 7、`NoteShareDialog.prepare` 4、`SharedNoteScreen` 8、`shareLink` 6、`noteShareApi` +6、web `share` 13。
- 验证：全量 Jest `224/1626`；后端 notes `128 passed/3 skipped`、根 `22 passed/2 skipped`、sync 65 passed、契约 1 passed；ESLint `0 errors/329 warnings`、bundle exit 0、原生命令 24/24 × 6。

### 第十八轮边界

- Web 公开页 `web/share.html` 尚未部署；客户端复制的 `https://zeroislenotes.com/share/<code>` 在部署（或改 `ZEROISLE_SHARE_URL`）前不可打开；生产 CORS 白名单当前不含新站点。
- 外部深链（自定义 scheme / Universal Link）未接入；当前只有应用内预览与 Web 页承接。
- 无密码分享每次访问（含刷新）都会计次；公开正文不含附件、标签、分类；`is_editable` 没有写入权限语义。

## 第十九轮已修复（从笔记创建提醒的路由被详情路由吞掉 / Django User 直写 Mongo）

- 现象一：客户端 `reminderApi.createReminderFromNote` 调用 `/reminders/reminders/from-note/`，该路径会先命中 router 的 `reminders/<pk>/` 详情路由（`pk="from-note"`），真实请求 404；后端虽有 `create_reminder_from_note`，但位于被同名 `reminder/views/` 包遮挡的 `reminder/views.py` 死文件中，且从未注册 URL。
- 现象二：旧实现把 DRF 的 Django `request.user` 直接用于 MongoEngine `Note.objects.get(user=...)` 并写入 `Reminder.user/note` 引用；真实用户必然 404 或 `InvalidDocument`。
- 修复：
  - 新增 `backend/reminder/views/from_note.py`，在 `reminder/urls.py` 的 router include **之前**注册 `path('from-note/', create_reminder_from_note)`，真实路径为顶层 `POST /api/v1/reminders/from-note/`；`backend/reminder/views/__init__.py` 导出该视图。
  - 视图改用 `common.mongo_user.get_mongo_user(request)` 解析 MongoUser；只允许关联当前用户、未删除的笔记；兼容 `reminder_time` 与 `due_date`；过去时间/非法时间/缺参返回 400，他人或已删除笔记返回 404。
  - 客户端 `src/config/api.js` 新增 `REMINDER.FROM_NOTE = '/reminders/from-note/'`，`reminderApi` 改用该常量，不再拼 `BASE + 'from-note/'`。
- 新增 `backend/reminder/tests/test_reminder_from_note.py` 7 条（成功关联、`due_date` 兼容、他人笔记/已删除笔记 404、缺参/过去时间/非法时间 400）；前端 `AddReminderFromNote.test.js` 3 条、编辑器提醒入口 2 条。
- 验证：契约 `total=338 ok=337 miss=0 double=0 slash=0 root_only=1`、`test_api_contract.py` 1 passed；`backend/reminder/tests` 58 passed；全量 Jest `233/1675`；ESLint `0 errors/328 warnings`、bundle exit 0、原生命令 24/24 × 6。
- 边界：`backend/reminder/views.py` 仍是被包遮挡的死文件，未删除；真实 8001/Mongo 与设备未验证。
