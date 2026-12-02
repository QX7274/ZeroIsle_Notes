/**
 * 笔记服务模块导出
 */

import { noteService } from './noteService';
import { noteUtils, NOTE_TYPES, NOTE_TYPE_COLORS } from './noteUtils';

// 注意：./syncService 已废弃（本地“同步”不访问后端，真正同步见 src/services/sync/syncService.js）
export {
  noteService,
  noteUtils,
  NOTE_TYPES,
  NOTE_TYPE_COLORS,
};
