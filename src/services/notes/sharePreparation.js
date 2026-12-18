/**
 * 创建分享前的笔记上行保障（NA-SHARE-04）。
 *
 * 具体实现已收敛到 `noteUploadPreparation.ensureNoteUploaded`，分享与
 * 「从笔记创建提醒」共用同一套判定；这里保留原导出名，避免调用方与测试漂移。
 */
import { ensureNoteUploaded } from './noteUploadPreparation';

export const ensureNoteUploadedForShare = ensureNoteUploaded;

export default { ensureNoteUploadedForShare };
