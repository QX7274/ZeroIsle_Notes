/**
 * 笔记加密的字节编解码（NA-EXT-06）。
 *
 * 原生模块只收发 base64；这里负责 UTF-8 文本 ↔ 字节 ↔ base64 的确定转换。
 * 不使用 Buffer / atob / btoa：Hermes、Jest、桌面调试三套运行时的全局对象
 * 并不一致，自己实现可保证同一明文在两端得到逐字节相同的输入。
 */

const BASE64_ALPHABET =
  'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

const BASE64_LOOKUP = (() => {
  const table = new Int16Array(128).fill(-1);
  for (let index = 0; index < BASE64_ALPHABET.length; index += 1) {
    table[BASE64_ALPHABET.charCodeAt(index)] = index;
  }
  return table;
})();

/** UTF-8 编码；未配对的代理项按 U+FFFD 处理（与 TextEncoder 一致）。 */
export const utf8Encode = input => {
  const text = input == null ? '' : String(input);
  const bytes = [];
  for (let index = 0; index < text.length; index += 1) {
    let code = text.charCodeAt(index);
    if (code >= 0xd800 && code <= 0xdbff) {
      const next = text.charCodeAt(index + 1);
      if (next >= 0xdc00 && next <= 0xdfff) {
        code = 0x10000 + ((code - 0xd800) << 10) + (next - 0xdc00);
        index += 1;
      } else {
        code = 0xfffd;
      }
    } else if (code >= 0xdc00 && code <= 0xdfff) {
      code = 0xfffd;
    }

    if (code < 0x80) {
      bytes.push(code);
    } else if (code < 0x800) {
      bytes.push(0xc0 | (code >> 6), 0x80 | (code & 0x3f));
    } else if (code < 0x10000) {
      bytes.push(
        0xe0 | (code >> 12),
        0x80 | ((code >> 6) & 0x3f),
        0x80 | (code & 0x3f),
      );
    } else {
      bytes.push(
        0xf0 | (code >> 18),
        0x80 | ((code >> 12) & 0x3f),
        0x80 | ((code >> 6) & 0x3f),
        0x80 | (code & 0x3f),
      );
    }
  }
  return Uint8Array.from(bytes);
};

/** UTF-8 解码；非法序列替换为 U+FFFD，绝不抛错。 */
export const utf8Decode = input => {
  const bytes = input instanceof Uint8Array ? input : Uint8Array.from(input || []);
  let output = '';
  for (let index = 0; index < bytes.length; ) {
    const first = bytes[index];
    let code;
    let consumed;
    if (first < 0x80) {
      code = first;
      consumed = 1;
    } else if ((first & 0xe0) === 0xc0) {
      code = first & 0x1f;
      consumed = 2;
    } else if ((first & 0xf0) === 0xe0) {
      code = first & 0x0f;
      consumed = 3;
    } else if ((first & 0xf8) === 0xf0) {
      code = first & 0x07;
      consumed = 4;
    } else {
      output += '�';
      index += 1;
      continue;
    }

    if (index + consumed > bytes.length) {
      output += '�';
      break;
    }
    let valid = true;
    for (let offset = 1; offset < consumed; offset += 1) {
      const continuation = bytes[index + offset];
      if ((continuation & 0xc0) !== 0x80) {
        valid = false;
        break;
      }
      code = (code << 6) | (continuation & 0x3f);
    }
    if (!valid) {
      output += '�';
      index += 1;
      continue;
    }
    if (
      (consumed === 2 && code < 0x80) ||
      (consumed === 3 && code < 0x800) ||
      (consumed === 4 && code < 0x10000) ||
      code > 0x10ffff ||
      (code >= 0xd800 && code <= 0xdfff)
    ) {
      output += '�';
      index += consumed;
      continue;
    }
    output += String.fromCodePoint(code);
    index += consumed;
  }
  return output;
};

export const bytesToBase64 = input => {
  const bytes = input instanceof Uint8Array ? input : Uint8Array.from(input || []);
  let result = '';
  for (let index = 0; index < bytes.length; index += 3) {
    const byteA = bytes[index];
    const byteB = index + 1 < bytes.length ? bytes[index + 1] : null;
    const byteC = index + 2 < bytes.length ? bytes[index + 2] : null;

    result += BASE64_ALPHABET[byteA >> 2];
    result += BASE64_ALPHABET[
      ((byteA & 0x03) << 4) | (byteB == null ? 0 : byteB >> 4)
    ];
    result +=
      byteB == null
        ? '='
        : BASE64_ALPHABET[
            ((byteB & 0x0f) << 2) | (byteC == null ? 0 : byteC >> 6)
          ];
    result += byteC == null ? '=' : BASE64_ALPHABET[byteC & 0x3f];
  }
  return result;
};

const decodeError = () => {
  const error = new Error('密文不是合法 base64');
  error.code = 'CRYPTO_INVALID_INPUT';
  return error;
};

export const base64ToBytes = input => {
  const text = typeof input === 'string' ? input.replace(/\s+/g, '') : '';
  if (!text || text.length % 4 !== 0) {
    throw decodeError();
  }
  const padding = text.endsWith('==') ? 2 : text.endsWith('=') ? 1 : 0;
  const dataLength = text.length - padding;
  const bytes = new Uint8Array((text.length / 4) * 3 - padding);
  let byteIndex = 0;

  for (let index = 0; index < text.length; index += 4) {
    const chunk = text.slice(index, index + 4);
    const values = [];
    for (let offset = 0; offset < 4; offset += 1) {
      const charCode = chunk.charCodeAt(offset);
      if (charCode === 0x3d && index + offset >= dataLength) {
        values.push(0);
        continue;
      }
      if (charCode >= 128) {
        throw decodeError();
      }
      const value = BASE64_LOOKUP[charCode];
      if (value < 0) {
        throw decodeError();
      }
      values.push(value);
    }
    const combined =
      (values[0] << 18) | (values[1] << 12) | (values[2] << 6) | values[3];
    if (byteIndex < bytes.length) {
      bytes[byteIndex] = (combined >> 16) & 0xff;
      byteIndex += 1;
    }
    if (byteIndex < bytes.length) {
      bytes[byteIndex] = (combined >> 8) & 0xff;
      byteIndex += 1;
    }
    if (byteIndex < bytes.length) {
      bytes[byteIndex] = combined & 0xff;
      byteIndex += 1;
    }
  }
  return bytes;
};

export const textToBase64 = text => bytesToBase64(utf8Encode(text));
export const base64ToText = value => utf8Decode(base64ToBytes(value));
