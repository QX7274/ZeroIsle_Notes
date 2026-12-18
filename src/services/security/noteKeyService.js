/**
 * 笔记主密钥（MK）生命周期（NA-EXT-06）。
 *
 * 阶段 1 采用「设备生成 MK，存 Keychain/Keystore」：
 * - MK 32 字节，由原生 CSPRNG 生成，永不离开设备、永不上行；
 * - 每篇笔记的 DEK 由信封携带，并用 MK 包裹；
 * - Keychain service 按用户作用域隔离，避免同设备多账号共用一把 MK。
 *
 * 这不是最终形态：跨设备恢复、恢复码、分享重包装仍待产品决策。当前实现
 * 不提供任何 UI 入口，因此不会对用户宣称「已加密」。
 *
 * 失败策略：Keychain 不可用时抛错（fail closed），绝不生成只存在内存里的
 * 临时 MK —— 那样写出的密文在重启后永远解不开。
 */

import { Platform } from 'react-native';
import { logService } from '../../utils/logService';
import { base64ToBytes, bytesToBase64, utf8Encode } from './noteCryptoCodec';
import { randomBytes, sha256Bytes } from './noteCryptoService';
import { NOTE_DEK_BYTES } from './noteEnvelope';

export const NOTE_MASTER_KEY_SERVICE_PREFIX = 'com.zeroisle.note.master-key';
export const NOTE_KEY_UNAVAILABLE = 'NOTE_KEY_UNAVAILABLE';
export const NOTE_KEY_ID_BYTES = 8;
export const NOTE_KEY_ID_DOMAIN = 'zeroisle-note:v1:key-id:';

let Keychain = null;
if (Platform.OS !== 'web') {
  try {
    Keychain = require('react-native-keychain');
  } catch (error) {
    logService.warn('笔记主密钥：react-native-keychain 不可用', error);
  }
}

const cache = new Map();

const keyError = (code, message, cause) => {
  const error = new Error(message);
  error.code = code;
  if (cause) {
    error.cause = cause;
  }
  return error;
};

export const normalizeEncryptionScope = scope => {
  const raw = scope == null ? '' : String(scope).trim();
  if (!raw) {
    return 'device';
  }
  return raw.replace(/[^A-Za-z0-9_.-]/g, '_').slice(0, 96) || 'device';
};

export const masterKeyServiceName = scope =>
  `${NOTE_MASTER_KEY_SERVICE_PREFIX}.${normalizeEncryptionScope(scope)}`;

const ensureKeychain = () => {
  if (Platform.OS === 'web' || !Keychain) {
    throw keyError(NOTE_KEY_UNAVAILABLE, '当前平台无法安全保存笔记主密钥');
  }
  return Keychain;
};

const isValidMasterKey = value => {
  if (typeof value !== 'string' || !value) {
    return false;
  }
  try {
    return base64ToBytes(value).length === NOTE_DEK_BYTES;
  } catch (error) {
    return false;
  }
};

/**
 * 读取或首次生成指定作用域的主密钥（base64）。
 * 同一进程内缓存；Keychain 中的值才是唯一持久来源。
 */
export const getMasterKeyBase64 = async (scope = 'device') => {
  const normalized = normalizeEncryptionScope(scope);
  if (cache.has(normalized)) {
    return cache.get(normalized);
  }

  const keychain = ensureKeychain();
  const service = masterKeyServiceName(normalized);
  let stored = null;
  try {
    stored = await keychain.getGenericPassword({ service });
  } catch (error) {
    throw keyError(NOTE_KEY_UNAVAILABLE, '读取笔记主密钥失败', error);
  }

  if (stored && stored.password && isValidMasterKey(stored.password)) {
    cache.set(normalized, stored.password);
    return stored.password;
  }

  const generated = await randomBytes(NOTE_DEK_BYTES);
  if (!isValidMasterKey(generated)) {
    throw keyError('NOTE_KEY_GENERATION_FAILED', '生成的笔记主密钥长度不正确');
  }
  try {
    const saved = await keychain.setGenericPassword(
      'note_master_key',
      generated,
      { service },
    );
    if (saved === false) {
      throw new Error('Keychain 拒绝写入');
    }
  } catch (error) {
    throw keyError(NOTE_KEY_UNAVAILABLE, '保存笔记主密钥失败', error);
  }
  cache.set(normalized, generated);
  return generated;
};

/** 仅清进程内缓存；Keychain 中的密钥不变。 */
export const clearMasterKeyCache = () => {
  cache.clear();
};

/**
 * 只读取本机是否已有主密钥，不生成、不写库。
 * 新设备恢复/设置页用：返回 null 表示「本机还没有密钥」。
 */
export const peekMasterKeyBase64 = async (scope = 'device') => {
  const normalized = normalizeEncryptionScope(scope);
  if (cache.has(normalized)) {
    return cache.get(normalized);
  }
  const keychain = ensureKeychain();
  let stored = null;
  try {
    stored = await keychain.getGenericPassword({
      service: masterKeyServiceName(normalized),
    });
  } catch (error) {
    throw keyError(NOTE_KEY_UNAVAILABLE, '读取笔记主密钥失败', error);
  }
  if (stored && stored.password && isValidMasterKey(stored.password)) {
    cache.set(normalized, stored.password);
    return stored.password;
  }
  return null;
};

/**
 * 写入恢复得到的主密钥（不生成）；Keychain 写入失败直接抛错，绝不只留内存。
 */
export const setMasterKeyBase64 = async (scope, keyBase64) => {
  if (!isValidMasterKey(keyBase64)) {
    throw keyError('NOTE_KEY_INVALID', '笔记主密钥必须是 32 字节 base64');
  }
  const normalized = normalizeEncryptionScope(scope);
  const keychain = ensureKeychain();
  try {
    const saved = await keychain.setGenericPassword(
      'note_master_key',
      keyBase64,
      { service: masterKeyServiceName(normalized) },
    );
    if (saved === false) {
      throw new Error('Keychain 拒绝写入');
    }
  } catch (error) {
    throw keyError(NOTE_KEY_UNAVAILABLE, '保存笔记主密钥失败', error);
  }
  cache.set(normalized, keyBase64);
  return keyBase64;
};

/**
 * 主密钥的非秘密指纹（base64 8 字节），用于比对设备密钥与服务端恢复记录。
 * 不能反推主密钥，也不得单独作为认证凭据。
 */
export const computeNoteKeyId = async masterKeyBase64 => {
  if (!isValidMasterKey(masterKeyBase64)) {
    throw keyError('NOTE_KEY_INVALID', '笔记主密钥必须是 32 字节 base64');
  }
  const keyBytes = base64ToBytes(masterKeyBase64);
  const digest = await sha256Bytes(
    Uint8Array.from([...utf8Encode(NOTE_KEY_ID_DOMAIN), ...keyBytes]),
  );
  return bytesToBase64(digest.slice(0, NOTE_KEY_ID_BYTES));
};

/** 删除某作用域的主密钥（退出账号/重置加密时使用）。 */
export const resetMasterKey = async (scope = 'device') => {
  const normalized = normalizeEncryptionScope(scope);
  cache.delete(normalized);
  const keychain = ensureKeychain();
  try {
    await keychain.resetGenericPassword({
      service: masterKeyServiceName(normalized),
    });
  } catch (error) {
    throw keyError(NOTE_KEY_UNAVAILABLE, '删除笔记主密钥失败', error);
  }
};
