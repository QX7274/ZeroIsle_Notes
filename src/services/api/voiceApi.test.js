/**
 * voiceApi 契约回归（backend/voice_recognition/urls.py、views/transcription.py）
 *
 * - 转写走真实可用的 POST /voice-recognition/transcribe/
 * - 后端不存在的 /notes/{id}/append/、transcriptions/{id}/create-note/ 必须显式抛错
 */
jest.mock('./apiClient', () => ({
  __esModule: true,
  default: { get: jest.fn(), post: jest.fn(), put: jest.fn(), delete: jest.fn() },
}));

const api = require('./apiClient').default;
const voiceApi = require('./voiceApi');

describe('voiceApi 端点契约', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    api.get.mockResolvedValue({ data: {} });
    api.post.mockResolvedValue({ data: { text: 'hi', language: 'zh', id: 't1' } });
  });

  test('transcribeFromRecording 走 POST /voice-recognition/transcribe/，字段对齐后端', async () => {
    const result = await voiceApi.transcribeFromRecording('base64-audio', 'n-1');

    expect(api.post).toHaveBeenCalledTimes(1);
    expect(api.post).toHaveBeenCalledWith('/voice-recognition/transcribe/', {
      audio_base64: 'base64-audio',
      note_id: 'n-1',
    });
    expect(result).toEqual({
      success: true,
      text: 'hi',
      language: 'zh',
      id: 't1',
    });
  });

  test('saveTranscribedTextToNote 后端无 /notes/{id}/append/ → reject，且不发请求', async () => {
    await expect(voiceApi.saveTranscribedTextToNote('文本', 'n-1')).rejects.toThrow(
      '后端暂不支持 追加转写文本到笔记（见 docs/API契约缺陷池.md）'
    );
    expect(api.post).not.toHaveBeenCalled();
  });

  test('createNoteFromTranscription 后端无 create-note 动作 → reject，且不发请求', async () => {
    await expect(
      voiceApi.createNoteFromTranscription('t-1', { title: '会议纪要' })
    ).rejects.toThrow('后端暂不支持 从转录创建笔记（见 docs/API契约缺陷池.md）');
    expect(api.post).not.toHaveBeenCalled();
  });
});
