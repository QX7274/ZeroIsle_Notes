/**
 * 同步模型（兼容再导出）
 *
 * RISK-SYNC-005：本文件此前自带**第三份**与运行时不一致的 schema
 * （type/collection/document_id/is_synced/last_error/server_response），
 * 与 `schemas/offlineQueueSchema.js`、`schemas/syncInfoSchema.js` 及
 * `services/database/realmModels.js` 内联版本互相冲突。
 *
 * 现在统一以 `src/schemas/` 为单一来源，这里只做**再导出**，避免历史 import 路径失效。
 * 不要在本文件重新声明字段。
 */

import OfflineQueueSchema from '../schemas/offlineQueueSchema';
import SyncInfoSchema from '../schemas/syncInfoSchema';

export { OfflineQueueSchema, SyncInfoSchema };

// 兼容旧的默认导出形态（数组）
export const SyncModels = [SyncInfoSchema, OfflineQueueSchema];

export default SyncModels;
