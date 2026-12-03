const {
  parseNoteMetadata,
  serializeNoteMetadata,
  getNoteServerId,
} = require('../noteMetadata');

describe('noteMetadata', () => {
  test('解析 JSON 字符串 metadata', () => {
    expect(parseNoteMetadata('{"server_id":"srv-1","x":1}')).toEqual({
      server_id: 'srv-1',
      x: 1,
    });
  });

  test('非法/空 metadata 退回空对象', () => {
    expect(parseNoteMetadata(null)).toEqual({});
    expect(parseNoteMetadata('')).toEqual({});
    expect(parseNoteMetadata('not-json')).toEqual({});
    expect(parseNoteMetadata('[]')).toEqual({});
  });

  test('兼容历史对象 metadata', () => {
    expect(parseNoteMetadata({ server_id: 'srv-2' })).toEqual({ server_id: 'srv-2' });
  });

  test('序列化为 JSON 字符串', () => {
    expect(serializeNoteMetadata({ server_id: 'srv-3' })).toBe('{"server_id":"srv-3"}');
    expect(serializeNoteMetadata(undefined)).toBe('{}');
  });

  test('getNoteServerId 同时支持字符串与对象', () => {
    expect(getNoteServerId({ metadata: '{"server_id":"srv-4"}' })).toBe('srv-4');
    expect(getNoteServerId({ metadata: { server_id: 'srv-5' } })).toBe('srv-5');
    expect(getNoteServerId({ metadata: null })).toBeNull();
    expect(getNoteServerId(null)).toBeNull();
  });
});
