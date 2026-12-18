/**
 * 笔记加密恢复码（NA-EXT-06 恢复设计，2026-12-18）。
 *
 * 恢复码 = 240 bit 随机数（30 字节）的 Crockford Base32 编码（48 字符）
 * 加 2 个校验字符，展示时带 `ZR1-` 前缀与连字符分组：
 *   ZR1-XXXXXX-XXXXXX-XXXXXX-XXXXXX-XXXXXX-XXXXXX-XXXXXX-XXXXXX-CC
 *
 * 校验字符只防抄写错误，不是安全认证：真正的完整性由恢复 blob 的
 * AES-256-GCM 标签保证。恢复码明文绝不落盘、写日志或发往服务端。
 */

import { base64ToBytes } from './noteCryptoCodec';
import { randomBytes, sha256Bytes } from './noteCryptoService';

export const RECOVERY_CODE_PREFIX = 'ZR1';
export const RECOVERY_SECRET_BYTES = 30;
export const RECOVERY_CODE_BODY_LENGTH = 48;
export const RECOVERY_CHECKSUM_LENGTH = 2;
export const RECOVERY_CODE_ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
export const RECOVERY_CODE_ERROR = 'RECOVERY_CODE_INVALID';
export const RECOVERY_CODE_CHECKSUM_ERROR = 'RECOVERY_CODE_CHECKSUM_MISMATCH';
export const RECOVERY_CHECKSUM_DOMAIN = 'zeroisle-note:v1:recovery-checksum:';

const ALPHABET_LOOKUP = (() => {
  const table = new Map();
  for (let index = 0; index < RECOVERY_CODE_ALPHABET.length; index += 1) {
    table.set(RECOVERY_CODE_ALPHABET[index], index);
  }
  return table;
})();

const codeError = (code, message) => {
  const error = new Error(message);
  error.code = code;
  return error;
};

/** 字节 → Crockford Base32（不补 padding；30 字节正为 48 字符）。 */
export const encodeRecoveryBase32 = bytes => {
  const input = bytes instanceof Uint8Array ? bytes : Uint8Array.from(bytes || []);
  let buffer = 0;
  let bits = 0;
  let output = '';
  for (let index = 0; index < input.length; index += 1) {
    buffer = (buffer << 8) | input[index];
    bits += 8;
    while (bits >= 5) {
      const value = (buffer >> (bits - 5)) & 0x1f;
      output += RECOVERY_CODE_ALPHABET[value];
      bits -= 5;
    }
    buffer &= (1 << bits) - 1;
  }
  if (bits > 0) {
    output += RECOVERY_CODE_ALPHABET[(buffer << (5 - bits)) & 0x1f];
  }
  return output;
};

/** Crockford Base32 → 字节；遇到非法字符或长度不符抛错。 */
export const decodeRecoveryBase32 = text => {
  if (typeof text !== 'string' || !text) {
    throw codeError(RECOVERY_CODE_ERROR, '恢复码格式不正确');
  }
  const bytes = [];
  let buffer = 0;
  let bits = 0;
  for (let index = 0; index < text.length; index += 1) {
    const value = ALPHABET_LOOKUP.get(text[index]);
    if (value === undefined) {
      throw codeError(RECOVERY_CODE_ERROR, '恢复码格式不正确');
    }
    buffer = (buffer << 5) | value;
    bits += 5;
    if (bits >= 8) {
      bytes.push((buffer >> (bits - 8)) & 0xff);
      bits -= 8;
    }
    buffer &= (1 << bits) - 1;
  }
  return Uint8Array.from(bytes);
};

/**
 * 规范化用户输入并拆分 body/checksum；同步步骤就能暴露格式错误。
 * @returns {{normalized:string, body:string, checksum:string}}
 */
export const normalizeRecoveryCode = input => {
  if (typeof input !== 'string' || !input.trim()) {
    throw codeError(RECOVERY_CODE_ERROR, '请输入恢复码');
  }
  const compact = input
    .toUpperCase()
    .replace(/[\s\-_]+/g, '')
    .replace(/O/g, '0')
    .replace(/[IL]/g, '1');
  if (!compact.startsWith(RECOVERY_CODE_PREFIX)) {
    throw codeError(RECOVERY_CODE_ERROR, '恢复码格式不正确（应以 ZR1 开头）');
  }
  const rest = compact.slice(RECOVERY_CODE_PREFIX.length);
  if (
    rest.length !==
    RECOVERY_CODE_BODY_LENGTH + RECOVERY_CHECKSUM_LENGTH
  ) {
    throw codeError(RECOVERY_CODE_ERROR, '恢复码长度不正确');
  }
  const body = rest.slice(0, RECOVERY_CODE_BODY_LENGTH);
  const checksum = rest.slice(RECOVERY_CODE_BODY_LENGTH);
  for (let index = 0; index < rest.length; index += 1) {
    if (!ALPHABET_LOOKUP.has(rest[index])) {
      throw codeError(RECOVERY_CODE_ERROR, '恢复码包含无法识别的字符');
    }
  }
  return {
    normalized: `${RECOVERY_CODE_PREFIX}${body}${checksum}`,
    body,
    checksum,
  };
};

export const formatRecoveryCode = (body, checksum) => {
  if (
    typeof body !== 'string' ||
    body.length !== RECOVERY_CODE_BODY_LENGTH ||
    typeof checksum !== 'string' ||
    checksum.length !== RECOVERY_CHECKSUM_LENGTH
  ) {
    throw codeError(RECOVERY_CODE_ERROR, '恢复码格式不正确');
  }
  const groups = body.match(/.{1,6}/g) || [];
  return `${RECOVERY_CODE_PREFIX}-${groups.join('-')}-${checksum}`;
};

/** 计算 2 字符校验；取 SHA-256 摘要前 10 bit 映射到 Base32。 */
export const computeRecoveryChecksum = async secretBytes => {
  const secret =
    secretBytes instanceof Uint8Array
      ? secretBytes
      : Uint8Array.from(secretBytes || []);
  if (secret.length !== RECOVERY_SECRET_BYTES) {
    throw codeError(RECOVERY_CODE_ERROR, '恢复码随机长度不正确');
  }
  const domain = Uint8Array.from(RECOVERY_CHECKSUM_DOMAIN, char =>
    char.charCodeAt(0),
  );
  const digest = await sha256Bytes(
    Uint8Array.from([...domain, ...secret]),
  );
  const value = (((digest[0] & 0xff) << 2) | ((digest[1] & 0xff) >> 6)) & 0x3ff;
  return (
    RECOVERY_CODE_ALPHABET[value >> 5] + RECOVERY_CODE_ALPHABET[value & 0x1f]
  );
};

/**
 * 生成恢复码。传入 secretBase64 仅供已知向量测试，生产调用不带参数。
 * @returns {Promise<{code:string, normalized:string, secretBytes:Uint8Array}>}
 */
export const createRecoveryCode = async ({ secretBase64 } = {}) => {
  let secretBytes;
  if (secretBase64 != null) {
    if (typeof secretBase64 !== 'string' || !secretBase64) {
      throw codeError(RECOVERY_CODE_ERROR, '恢复码随机值不是合法 base64');
    }
    secretBytes = base64ToBytes(secretBase64);
  } else {
    const encoded = await randomBytes(RECOVERY_SECRET_BYTES);
    secretBytes = base64ToBytes(encoded);
  }
  if (secretBytes.length !== RECOVERY_SECRET_BYTES) {
    throw codeError(RECOVERY_CODE_ERROR, '恢复码随机长度不正确');
  }
  const body = encodeRecoveryBase32(secretBytes);
  if (body.length !== RECOVERY_CODE_BODY_LENGTH) {
    throw codeError(RECOVERY_CODE_ERROR, '恢复码编码长度不正确');
  }
  const checksum = await computeRecoveryChecksum(secretBytes);
  return {
    code: formatRecoveryCode(body, checksum),
    normalized: `${RECOVERY_CODE_PREFIX}${body}${checksum}`,
    secretBytes,
  };
};

/**
 * 解析并校验恢复码，返回 30 字节随机值（仅内存使用）。
 * @returns {Promise<{bytes:Uint8Array, code:string, normalized:string}>}
 */
export const parseRecoveryCode = async input => {
  const { normalized, body, checksum } = normalizeRecoveryCode(input);
  const bytes = decodeRecoveryBase32(body);
  if (bytes.length !== RECOVERY_SECRET_BYTES) {
    throw codeError(RECOVERY_CODE_ERROR, '恢复码长度不正确');
  }
  const expected = await computeRecoveryChecksum(bytes);
  if (expected !== checksum) {
    throw codeError(
      RECOVERY_CODE_CHECKSUM_ERROR,
      '恢复码校验失败，请检查是否抄错',
    );
  }
  return { bytes, code: formatRecoveryCode(body, checksum), normalized };
};
