# 项目文档索引

> 本目录是零屿笔记（ZeroIsle Notes）的文档与工程台账入口。历史资料统一归档在 `docs/archive/`，仅作追溯，**不作为当前状态依据**；当前状态以代码、`docs/发布门禁报告.md` 与 `docs/测试证据索引.md` 为准。

## 当前有效文档

| 文档 | 用途 |
|---|---|
| [开发与测试总控提示词.md](开发与测试总控提示词.md) | 新一轮开发/审查的入口提示词 |
| [当前开发指引.md](当前开发指引.md) | 当前环境、设备与执行口径 |
| [开发记录.md](开发记录.md) | 按批次记录的开发内容、验证结果与边界 |
| [测试证据索引.md](测试证据索引.md) | 各批次命令、用例数与证据等级 |
| [风险与阻塞清单.md](风险与阻塞清单.md) | 风险、阻塞项与解除条件 |
| [发布门禁报告.md](发布门禁报告.md) | 发布门禁结论（当前 `NOT_READY`） |
| [页面能力矩阵.md](页面能力矩阵.md) | 页面/能力实现状态与验证边界 |
| [上线验收矩阵.md](上线验收矩阵.md) | ACC 验收项与证据状态 |
| [DOC_GAP_TRACKER.md](DOC_GAP_TRACKER.md) | 文档/能力缺口台账（GAP-*） |
| [API契约缺陷池.md](API契约缺陷池.md) | 客户端—后端契约缺陷记录 |
| [ARCHITECTURE.md](ARCHITECTURE.md) | 三栈（RN / 后端 / 管理后台）架构说明 |
| [笔记端到端加密设计评估_2026-12-11.md](笔记端到端加密设计评估_2026-12-11.md) | 笔记加密与密钥恢复设计（含 §9 恢复设计） |
| [手写体验优化设计与契约.md](手写体验优化设计与契约.md) | 手写/工具栏体验契约 |
| [toolbar-feature-completion-plan.md](toolbar-feature-completion-plan.md) | 工具栏能力补齐计划 |
| [toolbar-implementation-guide.md](toolbar-implementation-guide.md) | 工具栏实现说明 |
| [审查/](审查/README.md) | 系统审查报告、分域审查与各批次修复记录 |

## 历史归档（docs/archive/）

- `archive/Info/`：原根目录 `Info/` 下的早期开发手册、部署指南与模型说明。
- `archive/analysis-reports/`、`archive/historical-reports/`、`archive/tasks-2025-12-15/`、`archive/模块核查方案/`：2025 年阶段报告与核查方案。
- `archive/optimization-docs/`、`archive/module-status/`、`archive/模块功能-核查与优化记录/`、`archive/模块功能核查与优化记录/`：历史优化记录与状态快照。
- `archive/PENDING_WORK_GUIDE.md`、`archive/E2E_SUMMARY.md`、`archive/shrimp-rules.md`：旧规划、历史 E2E 结果与旧开发守则。
- `archive/DOC_GAP_TRACKER-历史归档.md`、`archive/生产上线整改总控-历史归档.md`：早期归档版台账。

归档文件仅用于历史追溯；与当前代码/门禁结论冲突时，以 [发布门禁报告.md](发布门禁报告.md) 和 [测试证据索引.md](测试证据索引.md) 为准。

## 仓库结构约定

- `src/`、`index.js`、`android/`、`ios/`：React Native 应用及原生模块。
- `backend/`：主 REST API（Django + MongoEngine）。
- `admin_system/backend`、`admin_system/frontend`：独立管理后台，不被 RN 应用导入。
- `web/`：静态官网；`electron/` 封装 `web-build/` 产物，二者不参与应用构建。
- `scripts/`：校验、诊断、部署与报告生成辅助脚本（如 `api_contract.py`、`check_native_command_reachability.mjs`、`metro_blocklist_check.js`）。
- 本地证据、构建产物（`node_modules/`、`android/**/build/`、`ios/Pods/`、`.local/` 等）已在 `.gitignore` 中忽略，不进入版本库。
