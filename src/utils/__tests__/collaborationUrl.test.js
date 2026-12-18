/**
 * 协作地址与 ID 校验（NA-EXT-04）：
 * - 只有服务端 UUID 才能生成 WebSocket 地址；
 * - 本地 ObjectId / 空 token 必须返回 null，避免后端 4003 后才知道 ID 不对；
 * - http→ws、https→wss，token 需要 URL 编码。
 */
const {
  isServerNoteId,
  buildCollaborationUrl,
} = require('../collaborationUrl');

const SERVER_ID = '33333333-3333-5333-8333-333333333333';
const LOCAL_ID = '507f1f77bcf86cd799439011';

describe('collaborationUrl', () => {
  test('isServerNoteId 只接受 UUID', () => {
    expect(isServerNoteId(SERVER_ID)).toBe(true);
    expect(isServerNoteId(SERVER_ID.toUpperCase())).toBe(true);
    expect(isServerNoteId(LOCAL_ID)).toBe(false);
    expect(isServerNoteId('')).toBe(false);
    expect(isServerNoteId(null)).toBe(false);
  });

  test('http 地址转 ws 并带 token', () => {
    expect(
      buildCollaborationUrl('http://127.0.0.1:8001', SERVER_ID, 'abc def'),
    ).toBe(
      `ws://127.0.0.1:8001/ws/notes/${SERVER_ID}/collaborate/?token=abc%20def`,
    );
  });

  test('https 地址转 wss，尾斜杠被裁剪', () => {
    expect(
      buildCollaborationUrl('https://api.example.com/', SERVER_ID, 't'),
    ).toBe(`wss://api.example.com/ws/notes/${SERVER_ID}/collaborate/?token=t`);
  });

  test('本地 ObjectId 不生成地址', () => {
    expect(buildCollaborationUrl('http://127.0.0.1:8001', LOCAL_ID, 't')).toBeNull();
  });

  test('空 token / 空地址不生成 URL', () => {
    expect(buildCollaborationUrl('http://127.0.0.1:8001', SERVER_ID, '')).toBeNull();
    expect(buildCollaborationUrl('', SERVER_ID, 't')).toBeNull();
  });
});
