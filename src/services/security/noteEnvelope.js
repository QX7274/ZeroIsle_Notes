/**
 * 笔记加密信封 v1（NA-EXT-06）。
 *
 * 服务端只存本文件的 envelope：内容密文 + 被主密钥包裹的每笔记 DEK。
 * 明文永远是 JSON（标题/正文/结构化内容/附件元数据/标签名），AAD 绑定
 * 笔记 ID，防止把 A 笔记的密文挪到 B 笔记上仍能解开。
 *
 * 格式：
 * {
 *   v: 1,
 *   alg: "aes-256-gcm",
 *   note_id: "<服务端 UUID>",
 *   nonce: "<base64 12B>",
 *   ciphertext: "<base64 ciphertext||tag>",
 *   wrapped_dek: { nonce: "<base64 12B>", ciphertext: "<base64 48B>" }
 * }
 *
 * 约束：
 * - 每次加密生成新的 DEK 与两个新 nonce；禁止复用。
 * - 信封不允许携带未知字段：避免把明文借道 envelope 上行。
 * - 解密失败统一抛错，不返回部分明文。
 */

import {
  decryptBytes,
  encryptBytes,
  NOTE_CRYPTO_INVALID_INPUT,
  randomBytes,
} from './noteCryptoService';
import {
  base64ToBytes,
  bytesToBase64,
  utf8Decode,
  utf8Encode,
} from './noteCryptoCodec';

export const NOTE_ENCRYPTION_VERSION = 1;
export const NOTE_ENCRYPTION_ALG = 'aes-256-gcm';
export const NOTE_DEK_BYTES = 32;
export const NOTE_GCM_NONCE_BYTES = 12;
export const NOTE_GCM_TAG_BYTES = 16;

const ENVELOPE_KEYS = ['v', 'alg', 'note_id', 'nonce', 'ciphertext', 'wrapped_dek'];
const WRAPPED_DEK_KEYS = ['nonce', 'ciphertext'];

const invalidEnvelope = message => {
  const error = new Error(message);
  error.code = NOTE_CRYPTO_INVALID_INPUT;
  return error;
};

const decodeBase64Strict = (value, label, expectedBytes) => {
  if (typeof value !== 'string' || !value) {
    throw invalidEnvelope(`${label}缺失`);
  }
  let bytes;
  try {
    bytes = base64ToBytes(value);
  } catch (error) {
    throw invalidEnvelope(`${label}不是合法 base64`);
  }
  if (expectedBytes != null && bytes.length !== expectedBytes) {
    throw invalidEnvelope(`${label}长度不正确`);
  }
  return bytes;
};

export const buildContentAad = noteId => `zeroisle-note:v1:content:${String(noteId)}`;
export const buildDekAad = noteId => `zeroisle-note:v1:dek:${String(noteId)}`;

/** 严格校验服务端回传/本地缓存的信封；未知字段直接拒绝。 */
export const validateEnvelope = (envelope, noteId) => {
  if (!envelope || typeof envelope !== 'object' || Array.isArray(envelope)) {
    return { valid: false, reason: 'envelope_not_object' };
  }
  const keys = Object.keys(envelope);
  if (
    keys.length !== ENVELOPE_KEYS.length ||
    keys.some(key => !ENVELOPE_KEYS.includes(key))
  ) {
    return { valid: false, reason: 'unexpected_envelope_fields' };
  }
  if (envelope.v !== NOTE_ENCRYPTION_VERSION) {
    return { valid: false, reason: 'unsupported_version' };
  }
  if (envelope.alg !== NOTE_ENCRYPTION_ALG) {
    return { valid: false, reason: 'unsupported_algorithm' };
  }
  if (typeof envelope.note_id !== 'string' || !envelope.note_id) {
    return { valid: false, reason: 'missing_note_id' };
  }
  if (noteId != null && envelope.note_id !== String(noteId)) {
    return { valid: false, reason: 'note_id_mismatch' };
  }
  if (!envelope.wrapped_dek || typeof envelope.wrapped_dek !== 'object') {
    return { valid: false, reason: 'missing_wrapped_dek' };
  }
  const wrappedKeys = Object.keys(envelope.wrapped_dek);
  if (
    wrappedKeys.length !== WRAPPED_DEK_KEYS.length ||
    wrappedKeys.some(key => !WRAPPED_DEK_KEYS.includes(key))
  ) {
    return { valid: false, reason: 'unexpected_wrapped_dek_fields' };
  }
  try {
    decodeBase64Strict(envelope.nonce, 'nonce', NOTE_GCM_NONCE_BYTES);
    const ciphertext = decodeBase64Strict(envelope.ciphertext, 'ciphertext');
    if (ciphertext.length < NOTE_GCM_TAG_BYTES) {
      return { valid: false, reason: 'ciphertext_too_short' };
    }
    decodeBase64Strict(
      envelope.wrapped_dek.nonce,
      'wrapped_dek.nonce',
      NOTE_GCM_NONCE_BYTES,
    );
    decodeBase64Strict(
      envelope.wrapped_dek.ciphertext,
      'wrapped_dek.ciphertext',
      NOTE_DEK_BYTES + NOTE_GCM_TAG_BYTES,
    );
  } catch (error) {
    return { valid: false, reason: 'invalid_base64' };
  }
  return { valid: true };
};

export const parseEnvelope = value => {
  if (value && typeof value === 'object') {
    return value;
  }
  if (typeof value !== 'string' || !value) {
    return null;
  }
  try {
    const parsed = JSON.parse(value);
    return parsed && typeof parsed === 'object' ? parsed : null;
  } catch (error) {
    return null;
  }
};

export const serializeEnvelope = envelope =>
  envelope ? JSON.stringify(envelope) : '';

/**
 * 用主密钥加密笔记明文，并生成被主密钥包裹的 DEK。
 * @param {{noteId:string, payload:Object, masterKeyBase64:string}} params
 * @returns {Promise<Object>} envelope
 */
export const sealEnvelope = async ({ noteId, payload, masterKeyBase64 }) => {
  const id = String(noteId || '');
  if (!id) {
    throw invalidEnvelope('加密笔记缺少服务端 ID');
  }
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    throw invalidEnvelope('加密笔记明文必须是对象');
  }
  const masterKey = decodeBase64Strict(masterKeyBase64, '主密钥', NOTE_DEK_BYTES);

  const dekBase64 = await randomBytes(NOTE_DEK_BYTES);
  const dekBytes = decodeBase64Strict(dekBase64, 'DEK', NOTE_DEK_BYTES);
  const contentNonce = await randomBytes(NOTE_GCM_NONCE_BYTES);
  const dekNonce = await randomBytes(NOTE_GCM_NONCE_BYTES);

  let plaintext;
  try {
    plaintext = utf8Encode(JSON.stringify(payload));
  } catch (error) {
    throw invalidEnvelope('笔记明文无法序列化');
  }

  const ciphertext = await encryptBytes({
    keyBase64: bytesToBase64(dekBytes),
    nonceBase64: contentNonce,
    plaintext,
    aad: utf8Encode(buildContentAad(id)),
  });

  const wrappedDek = await encryptBytes({
    keyBase64: bytesToBase64(masterKey),
    nonceBase64: dekNonce,
    plaintext: dekBytes,
    aad: utf8Encode(buildDekAad(id)),
  });

  return {
    v: NOTE_ENCRYPTION_VERSION,
    alg: NOTE_ENCRYPTION_ALG,
    note_id: id,
    nonce: contentNonce,
    ciphertext,
    wrapped_dek: {
      nonce: dekNonce,
      ciphertext: wrappedDek,
    },
  };
};

/**
 * 解开信封。错密钥、篡改、AAD 不匹配都会失败（code=CRYPTO_AUTH_FAILED）。
 * @returns {Promise<Object>} 明文 JSON
 */
export const openEnvelope = async ({ envelope, noteId, masterKeyBase64 }) => {
  const id = String(noteId || '');
  const validation = validateEnvelope(envelope, id);
  if (!validation.valid) {
    throw invalidEnvelope(`加密信封无效：${validation.reason}`);
  }
  const masterKey = decodeBase64Strict(masterKeyBase64, '主密钥', NOTE_DEK_BYTES);

  const dekBytes = await decryptBytes({
    keyBase64: bytesToBase64(masterKey),
    nonceBase64: envelope.wrapped_dek.nonce,
    ciphertextBase64: envelope.wrapped_dek.ciphertext,
    aad: utf8Encode(buildDekAad(id)),
  });
  if (dekBytes.length !== NOTE_DEK_BYTES) {
    throw invalidEnvelope('解包后的 DEK 长度不正确');
  }

  const plaintext = await decryptBytes({
    keyBase64: bytesToBase64(dekBytes),
    nonceBase64: envelope.nonce,
    ciphertextBase64: envelope.ciphertext,
    aad: utf8Encode(buildContentAad(id)),
  });

  let payload;
  try {
    payload = JSON.parse(utf8Decode(plaintext));
  } catch (error) {
    throw invalidEnvelope('笔记明文不是合法 JSON');
  }
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    throw invalidEnvelope('笔记明文必须是对象');
  }
  return payload;
};
