/**
 * 笔记 AES-256-GCM 原生桥（NA-EXT-06）。
 *
 * 原生模块（Android: NoteCryptoModule.java / iOS: NoteCryptoModule.swift）
 * 提供 randomBytes/encrypt/decrypt 与恢复所需的 sha256/hkdfSha256；本文件负责把
 * 回调错误归一化成带 code 的 Error，并保证模块缺失时显式失败，绝不降级到
 * JS 自拼加密。
 */

import { NativeModules } from 'react-native';
import { base64ToBytes, bytesToBase64 } from './noteCryptoCodec';

export const NOTE_CRYPTO_UNAVAILABLE = 'NOTE_CRYPTO_UNAVAILABLE';
export const NOTE_CRYPTO_AUTH_FAILED = 'CRYPTO_AUTH_FAILED';
export const NOTE_CRYPTO_INVALID_INPUT = 'CRYPTO_INVALID_INPUT';

const createError = (code, message, cause) => {
  const error = new Error(message);
  error.code = code;
  if (cause) {
    error.cause = cause;
  }
  return error;
};

export const getNoteCryptoModule = () => {
  const module = NativeModules ? NativeModules.NoteCrypto : null;
  if (
    !module ||
    typeof module.randomBytes !== 'function' ||
    typeof module.encrypt !== 'function' ||
    typeof module.decrypt !== 'function'
  ) {
    throw createError(
      NOTE_CRYPTO_UNAVAILABLE,
      '当前平台没有可用的笔记加密模块',
    );
  }
  return module;
};

export const isNoteCryptoAvailable = () => {
  try {
    getNoteCryptoModule();
    return true;
  } catch (error) {
    return false;
  }
};

export const isRecoveryCryptoAvailable = () => {
  try {
    const module = getNoteCryptoModule();
    return (
      typeof module.sha256 === 'function' &&
      typeof module.hkdfSha256 === 'function'
    );
  } catch (error) {
    return false;
  }
};

const callNative = async (method, ...args) => {
  const module = getNoteCryptoModule();
  if (typeof module[method] !== 'function') {
    throw createError(
      NOTE_CRYPTO_UNAVAILABLE,
      '当前平台没有可用的笔记加密模块',
    );
  }
  try {
    return await module[method](...args);
  } catch (error) {
    const code =
      error && typeof error.code === 'string'
        ? error.code
        : method === 'decrypt'
          ? NOTE_CRYPTO_AUTH_FAILED
          : 'CRYPTO_ERROR';
    throw createError(code, (error && error.message) || '笔记加密原语调用失败', error);
  }
};

/** @returns {Promise<string>} base64 随机字节 */
export const randomBytes = async length => {
  const count = Number(length);
  if (!Number.isInteger(count) || count <= 0) {
    throw createError(NOTE_CRYPTO_INVALID_INPUT, '随机字节长度必须是正整数');
  }
  const result = await callNative('randomBytes', count);
  if (typeof result !== 'string' || !result) {
    throw createError('CRYPTO_ERROR', '原生随机数返回为空');
  }
  return result;
};

/**
 * AES-256-GCM 加密。
 * @param {{keyBase64:string, nonceBase64:string, plaintext:Uint8Array, aad:Uint8Array}} params
 * @returns {Promise<string>} base64(ciphertext || 16 字节 tag)
 */
export const encryptBytes = async ({ keyBase64, nonceBase64, plaintext, aad }) => {
  const result = await callNative(
    'encrypt',
    keyBase64,
    nonceBase64,
    bytesToBase64(plaintext),
    bytesToBase64(aad || new Uint8Array(0)),
  );
  if (typeof result !== 'string' || !result) {
    throw createError('CRYPTO_ERROR', '原生加密返回为空');
  }
  return result;
};

/**
 * AES-256-GCM 解密。认证失败时抛 code=CRYPTO_AUTH_FAILED，不返回部分明文。
 * @returns {Promise<Uint8Array>}
 */
export const decryptBytes = async ({ keyBase64, nonceBase64, ciphertextBase64, aad }) => {
  const result = await callNative(
    'decrypt',
    keyBase64,
    nonceBase64,
    ciphertextBase64,
    bytesToBase64(aad || new Uint8Array(0)),
  );
  if (typeof result !== 'string') {
    throw createError('CRYPTO_ERROR', '原生解密返回为空');
  }
  return base64ToBytes(result);
};

/**
 * SHA-256（恢复码校验、key_id 指纹）。
 * @param {Uint8Array} data
 * @returns {Promise<Uint8Array>} 32 字节摘要
 */
export const sha256Bytes = async data => {
  const payload = data instanceof Uint8Array ? data : Uint8Array.from(data || []);
  const result = await callNative('sha256', bytesToBase64(payload));
  if (typeof result !== 'string' || !result) {
    throw createError('CRYPTO_ERROR', '原生 SHA-256 返回为空');
  }
  const digest = base64ToBytes(result);
  if (digest.length !== 32) {
    throw createError('CRYPTO_ERROR', 'SHA-256 摘要长度不正确');
  }
  return digest;
};

/**
 * RFC 5869 HKDF-SHA256（恢复 KEK 派生）。
 * @param {{ikm:Uint8Array, salt?:Uint8Array, info?:Uint8Array, length:number}} params
 * @returns {Promise<Uint8Array>}
 */
export const hkdfSha256Bytes = async ({ ikm, salt, info, length }) => {
  const outputLength = Number(length);
  if (
    !Number.isInteger(outputLength) ||
    outputLength <= 0 ||
    outputLength > 255 * 32
  ) {
    throw createError(NOTE_CRYPTO_INVALID_INPUT, 'HKDF 输出长度不合法');
  }
  const result = await callNative(
    'hkdfSha256',
    bytesToBase64(ikm instanceof Uint8Array ? ikm : Uint8Array.from(ikm || [])),
    bytesToBase64(salt instanceof Uint8Array ? salt : Uint8Array.from(salt || [])),
    bytesToBase64(info instanceof Uint8Array ? info : Uint8Array.from(info || [])),
    outputLength,
  );
  if (typeof result !== 'string' || !result) {
    throw createError('CRYPTO_ERROR', '原生 HKDF 返回为空');
  }
  const derived = base64ToBytes(result);
  if (derived.length !== outputLength) {
    throw createError('CRYPTO_ERROR', 'HKDF 输出长度不正确');
  }
  return derived;
};
