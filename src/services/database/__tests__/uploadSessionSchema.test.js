import { getRealmConfig } from '../realmConfig';
import { UploadSessionSchema } from '../realmModels';

describe('UploadSession schema migration contract', () => {
  test('persists note and final attachment ownership fields at schema version 20', () => {
    const schema = UploadSessionSchema.properties;
    const config = getRealmConfig();

    expect(schema.noteId).toBe('string?');
    expect(schema.attachmentId).toBe('string?');
    // 19 -> 20（WS-T：新增 Note.last_opened_at）；20 -> 21（RISK-SYNC-005：SyncInfo.completed_at）；
    // 21 -> 22（Note.is_favorite：下行收藏状态可落库）；
    // 22 -> 23（Note 卡片/录音字段：cardStyle/cardData/word_count/audioFiles）；
    // 23 -> 24（Note.is_public：公开状态双向同步）；
    // 24 -> 25（Note.pdfText：PDF 正文进入搜索索引）；
    // 25 -> 26（Note.is_encrypted/encryptionVersion/encryptedPayload：加密信封落库）。
    // 这里仍然断言「当前确切版本」，每次提版本都需要同步更新本契约。
    expect(config.schemaVersion).toBe(26);
  });
});
