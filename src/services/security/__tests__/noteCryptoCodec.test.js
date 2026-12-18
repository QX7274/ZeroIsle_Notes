/**
 * NA-EXT-06：笔记加密编解码。
 *
 * 原生模块只收 base64，JS 必须先做确定性的 UTF-8 编码；这里直接以 Node
 * Buffer 作为参照，覆盖中文、emoji、长文本与非法输入。
 */
import {
  base64ToBytes,
  base64ToText,
  bytesToBase64,
  textToBase64,
  utf8Decode,
  utf8Encode,
} from '../noteCryptoCodec';

describe('noteCryptoCodec', () => {
  test.each([
    '',
    'hello world',
    '中文笔记：加密测试',
    'emoji 😀🚀 and accents é',
    'a'.repeat(1000),
    '\u0000\u0001\u007f',
  ])('UTF-8 与 Node Buffer 逐字节一致：%p', text => {
    const expected = Buffer.from(text, 'utf8');
    expect(Array.from(utf8Encode(text))).toEqual(Array.from(expected));
    expect(utf8Decode(expected)).toBe(text);
  });

  test('未配对的代理项编码为 U+FFFD，与 Buffer 一致', () => {
    const text = 'a\uD800b';
    expect(Array.from(utf8Encode(text))).toEqual(
      Array.from(Buffer.from(text, 'utf8')),
    );
    expect(utf8Decode(utf8Encode(text))).toBe('a�b');
  });

  test('base64 与 Node Buffer 互操作', () => {
    const bytes = Uint8Array.from([0, 1, 2, 250, 251, 252, 253]);
    const encoded = bytesToBase64(bytes);
    expect(encoded).toBe(Buffer.from(bytes).toString('base64'));
    expect(Array.from(base64ToBytes(encoded))).toEqual(Array.from(bytes));
    expect(textToBase64('中文🙂')).toBe(
      Buffer.from('中文🙂', 'utf8').toString('base64'),
    );
    expect(base64ToText(textToBase64('中文🙂'))).toBe('中文🙂');
  });

  test('非法 base64 抛出可识别错误', () => {
    expect(() => base64ToBytes('not base64!')).toThrow(
      expect.objectContaining({ code: 'CRYPTO_INVALID_INPUT' }),
    );
    // 长度不是 4 的倍数。
    expect(() => base64ToBytes('abc')).toThrow(
      expect.objectContaining({ code: 'CRYPTO_INVALID_INPUT' }),
    );
    // 非 ASCII 字符。
    expect(() => base64ToBytes('中文字符')).toThrow(
      expect.objectContaining({ code: 'CRYPTO_INVALID_INPUT' }),
    );
  });
});
