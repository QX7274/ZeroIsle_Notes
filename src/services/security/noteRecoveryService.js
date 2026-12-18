/**
 * 笔记密钥恢复服务（NA-EXT-06 恢复设计，2026-12-18）。
 *
 * 恢复码 RK 只在本地参与 HKDF 派生：服务端只保存被恢复 KEK 包裹的 MK
 * （recovery_blob）与公开元数据。本模块负责：
 * - 恢复 blob 的严格结构校验、加解密（AES-256-GCM，AAD 绑定 user_id + version）；
 * - key_id 指纹比对，避免用错密钥覆盖本机或服务端密文；
 * - 与 Keychain/Keystore 主密钥、恢复记录 API 的高层衔接。
 *
 * 恢复码、KEK、MK 不得进入日志/Redux/Realm/离线队列。
 */

import {
  base64ToBytes,
  bytesToBase64,
  utf8Encode,
} from './noteCryptoCodec';
import {
  decryptBytes,
  encryptBytes,
  hkdfSha256Bytes,
  randomBytes,
} from './noteCryptoService';
import {
  RECOVERY_SECRET_BYTES,
  createRecoveryCode,
  parseRecoveryCode,
} from './recoveryCode';
import {
  computeNoteKeyId,
  getMasterKeyBase64,
  normalizeEncryptionScope,
  peekMasterKeyBase64,
  setMasterKeyBase64,
  NOTE_KEY_UNAVAILABLE,
} from './noteKeyService';
import {
  fetchRecoveryRecord,
  saveRecoveryRecord,
} from '../api/noteRecoveryApi';

export const RECOVERY_BLOB_VERSION = 1;
export const RECOVERY_BLOB_ALG = 'aes-256-gcm';
export const RECOVERY_KDF_NAME = 'hkdf-sha256';
export const RECOVERY_SALT_BYTES = 16;
export const RECOVERY_KEY_ID_BYTES = 8;
export const RECOVERY_GCM_NONCE_BYTES = 12;
export const RECOVERY_CIPHERTEXT_BYTES = 32 + 16;
export const RECOVERY_MASTER_KEY_BYTES = 32;
export const RECOVERY_BLOB_ERROR = 'RECOVERY_BLOB_INVALID';
export const RECOVERY_CODE_REJECTED = 'RECOVERY_CODE_REJECTED';
export const RECOVERY_KEY_CONFLICT = 'RECOVERY_KEY_CONFLICT';
export const RECOVERY_NOT_REGISTERED = 'RECOVERY_NOT_REGISTERED';

const RECOVERY_BLOB_KEYS = [
  'v',
  'alg',
  'user_id',
  'key_id',
  'version',
  'kdf',
  'nonce',
  'ciphertext',
];
const RECOVERY_KDF_KEYS = ['name', 'salt'];

const serviceError = (code, message, cause) => {
  const error = new Error(message);
  error.code = code;
  if (cause) {
    error.cause = cause;
  }
  return error;
};

export const buildRecoveryKekInfo = userId =>
  `zeroisle-note:v1:recovery-kek:${String(userId)}`;

export const buildRecoveryAad = (userId, version) =>
  `zeroisle-note:v1:recovery:${String(userId)}:${Number(version)}`;

const hasExactKeys = (value, expectedKeys) => {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return false;
  }
  const keys = Object.keys(value);
  return (
    keys.length === expectedKeys.length &&
    keys.every(key => expectedKeys.includes(key))
  );
};

const decodeBase64Strict = (value, label, expectedLength) => {
  if (typeof value !== 'string' || !value) {
    throw new Error(`missing_${label}`);
  }
  let bytes;
  try {
    bytes = base64ToBytes(value);
  } catch (error) {
    throw new Error(`invalid_base64_${label}`);
  }
  if (expectedLength != null && bytes.length !== expectedLength) {
    throw new Error(`invalid_length_${label}`);
  }
  return bytes;
};

/**
 * 严格校验服务端恢复记录/本地产物。未知字段、长度不符、user_id/version 不匹配均拒绝。
 * @returns {{valid:boolean, reason?:string}}
 */
export const validateRecoveryBlob = (blob, options = {}) => {
  if (!hasExactKeys(blob, RECOVERY_BLOB_KEYS)) {
    return { valid: false, reason: 'unexpected_or_missing_fields' };
  }
  if (blob.v !== RECOVERY_BLOB_VERSION) {
    return { valid: false, reason: 'unsupported_version' };
  }
  if (blob.alg !== RECOVERY_BLOB_ALG) {
    return { valid: false, reason: 'unsupported_algorithm' };
  }
  if (typeof blob.user_id !== 'string' || !blob.user_id) {
    return { valid: false, reason: 'missing_user_id' };
  }
  if (
    options.userId != null &&
    blob.user_id !== String(options.userId)
  ) {
    return { valid: false, reason: 'user_id_mismatch' };
  }
  if (!Number.isInteger(blob.version) || blob.version < 1) {
    return { valid: false, reason: 'invalid_version' };
  }
  if (options.version != null && blob.version !== options.version) {
    return { valid: false, reason: 'version_mismatch' };
  }
  if (!hasExactKeys(blob.kdf, RECOVERY_KDF_KEYS)) {
    return { valid: false, reason: 'unexpected_or_missing_kdf_fields' };
  }
  if (blob.kdf.name !== RECOVERY_KDF_NAME) {
    return { valid: false, reason: 'unsupported_kdf' };
  }
  try {
    decodeBase64Strict(blob.key_id, 'key_id', RECOVERY_KEY_ID_BYTES);
    decodeBase64Strict(blob.kdf.salt, 'salt', RECOVERY_SALT_BYTES);
    decodeBase64Strict(blob.nonce, 'nonce', RECOVERY_GCM_NONCE_BYTES);
    decodeBase64Strict(
      blob.ciphertext,
      'ciphertext',
      RECOVERY_CIPHERTEXT_BYTES,
    );
  } catch (error) {
    return { valid: false, reason: error.message };
  }
  return { valid: true };
};

export const assertValidRecoveryBlob = (blob, options = {}) => {
  const validation = validateRecoveryBlob(blob, options);
  if (!validation.valid) {
    throw serviceError(
      RECOVERY_BLOB_ERROR,
      `恢复记录无效：${validation.reason}`,
    );
  }
  return blob;
};

export const deriveRecoveryKek = async ({
  recoverySecretBytes,
  saltBytes,
  userId,
}) => {
  if (
    !(recoverySecretBytes instanceof Uint8Array) ||
    recoverySecretBytes.length !== RECOVERY_SECRET_BYTES
  ) {
    throw serviceError(RECOVERY_BLOB_ERROR, '恢复码随机值长度不正确');
  }
  if (!(saltBytes instanceof Uint8Array) || saltBytes.length !== RECOVERY_SALT_BYTES) {
    throw serviceError(RECOVERY_BLOB_ERROR, '恢复记录 salt 长度不正确');
  }
  if (!userId) {
    throw serviceError(RECOVERY_BLOB_ERROR, '缺少用户标识，无法派生恢复密钥');
  }
  return hkdfSha256Bytes({
    ikm: recoverySecretBytes,
    salt: saltBytes,
    info: utf8Encode(buildRecoveryKekInfo(userId)),
    length: 32,
  });
};

/**
 * 用恢复码包裹主密钥，生成可上传的 recovery_blob。
 * saltBase64/nonceBase64/recoverySecretBytes 仅供已知向量测试覆盖。
 */
export const sealRecoveryBlob = async ({
  masterKeyBase64,
  userId,
  version,
  recoverySecretBytes,
  saltBase64,
  nonceBase64,
}) => {
  if (typeof userId !== 'string' || !userId) {
    throw serviceError(RECOVERY_BLOB_ERROR, '缺少用户标识');
  }
  if (!Number.isInteger(version) || version < 1) {
    throw serviceError(RECOVERY_BLOB_ERROR, '恢复记录版本不正确');
  }
  if (
    !(recoverySecretBytes instanceof Uint8Array) ||
    recoverySecretBytes.length !== RECOVERY_SECRET_BYTES
  ) {
    throw serviceError(RECOVERY_BLOB_ERROR, '恢复码随机值长度不正确');
  }
  let masterKeyBytes;
  try {
    masterKeyBytes = decodeBase64Strict(
      masterKeyBase64,
      'master_key',
      RECOVERY_MASTER_KEY_BYTES,
    );
  } catch (error) {
    throw serviceError(RECOVERY_BLOB_ERROR, '主密钥长度不正确', error);
  }

  let saltBytes;
  let nonceBytes;
  try {
    saltBytes =
      saltBase64 != null
        ? decodeBase64Strict(saltBase64, 'salt', RECOVERY_SALT_BYTES)
        : base64ToBytes(await randomBytes(RECOVERY_SALT_BYTES));
    nonceBytes =
      nonceBase64 != null
        ? decodeBase64Strict(nonceBase64, 'nonce', RECOVERY_GCM_NONCE_BYTES)
        : base64ToBytes(await randomBytes(RECOVERY_GCM_NONCE_BYTES));
  } catch (error) {
    throw serviceError(RECOVERY_BLOB_ERROR, '恢复记录随机参数不正确', error);
  }

  const kekBytes = await deriveRecoveryKek({
    recoverySecretBytes,
    saltBytes,
    userId,
  });
  const ciphertext = await encryptBytes({
    keyBase64: bytesToBase64(kekBytes),
    nonceBase64: bytesToBase64(nonceBytes),
    plaintext: masterKeyBytes,
    aad: utf8Encode(buildRecoveryAad(userId, version)),
  });
  let ciphertextBytes;
  try {
    ciphertextBytes = base64ToBytes(ciphertext);
  } catch (error) {
    throw serviceError(RECOVERY_BLOB_ERROR, '恢复记录密文编码错误', error);
  }
  if (ciphertextBytes.length !== RECOVERY_CIPHERTEXT_BYTES) {
    throw serviceError(RECOVERY_BLOB_ERROR, '恢复记录密文长度不正确');
  }

  return {
    v: RECOVERY_BLOB_VERSION,
    alg: RECOVERY_BLOB_ALG,
    user_id: userId,
    key_id: await computeNoteKeyId(masterKeyBase64),
    version,
    kdf: {
      name: RECOVERY_KDF_NAME,
      salt: bytesToBase64(saltBytes),
    },
    nonce: bytesToBase64(nonceBytes),
    ciphertext,
  };
};

/**
 * 用恢复码解开 recovery_blob，返回主密钥（仅内存）与 key_id。
 * 错误恢复码/记录损坏统一返回 RECOVERY_CODE_REJECTED，不区分失败原因。
 */
export const openRecoveryBlob = async ({
  blob,
  userId,
  recoverySecretBytes,
}) => {
  assertValidRecoveryBlob(blob, { userId });
  if (
    !(recoverySecretBytes instanceof Uint8Array) ||
    recoverySecretBytes.length !== RECOVERY_SECRET_BYTES
  ) {
    throw serviceError(RECOVERY_BLOB_ERROR, '恢复码随机值长度不正确');
  }
  const saltBytes = base64ToBytes(blob.kdf.salt);
  const kekBytes = await deriveRecoveryKek({
    recoverySecretBytes,
    saltBytes,
    userId,
  });
  let masterKeyBytes;
  try {
    masterKeyBytes = await decryptBytes({
      keyBase64: bytesToBase64(kekBytes),
      nonceBase64: blob.nonce,
      ciphertextBase64: blob.ciphertext,
      aad: utf8Encode(buildRecoveryAad(userId, blob.version)),
    });
  } catch (error) {
    throw serviceError(
      RECOVERY_CODE_REJECTED,
      '恢复码不正确或恢复记录已损坏',
      error,
    );
  }
  if (masterKeyBytes.length !== RECOVERY_MASTER_KEY_BYTES) {
    throw serviceError(RECOVERY_CODE_REJECTED, '恢复出的主密钥长度不正确');
  }
  const masterKeyBase64 = bytesToBase64(masterKeyBytes);
  const keyId = await computeNoteKeyId(masterKeyBase64);
  if (keyId !== blob.key_id) {
    throw serviceError(RECOVERY_BLOB_ERROR, '恢复记录密钥指纹不一致');
  }
  return { masterKeyBase64, keyId, version: blob.version };
};

/** 读取服务端恢复记录 + 本机密钥状态（不返回任何密钥/恢复码）。 */
export const getRecoveryStatus = async ({ userId, scope } = {}) => {
  if (!userId) {
    throw serviceError(RECOVERY_BLOB_ERROR, '未获取到当前用户');
  }
  const normalizedScope = normalizeEncryptionScope(scope || userId);
  const record = await fetchRecoveryRecord();
  const localKey = await peekMasterKeyBase64(normalizedScope);
  const localKeyId = localKey ? await computeNoteKeyId(localKey) : null;
  const remoteKeyId =
    record.recovery && typeof record.recovery.key_id === 'string'
      ? record.recovery.key_id
      : null;
  return {
    userId: String(userId),
    scope: normalizedScope,
    localKeyPresent: Boolean(localKey),
    localKeyId,
    remotePresent: Boolean(record.recovery),
    remote: record.recovery,
    remoteVersion: record.version,
    remoteKeyId,
    keyMatchesRemote: Boolean(
      localKeyId && remoteKeyId && localKeyId === remoteKeyId,
    ),
    createdAt: record.createdAt,
    updatedAt: record.updatedAt,
  };
};

/**
 * 生成恢复码与待上传 blob（不落盘、不上传）。UI 展示恢复码并确认保存后，
 * 再调用 commitRecovery 上传。
 */
export const prepareRecovery = async ({
  userId,
  scope,
  expectedVersion = 0,
  version,
  recoverySecretBase64,
}) => {
  if (typeof userId !== 'string' || !userId) {
    throw serviceError(RECOVERY_BLOB_ERROR, '未获取到当前用户');
  }
  if (!Number.isInteger(expectedVersion) || expectedVersion < 0) {
    throw serviceError(RECOVERY_BLOB_ERROR, '恢复记录基线版本不正确');
  }
  const targetVersion = version != null ? version : expectedVersion + 1;
  if (!Number.isInteger(targetVersion) || targetVersion !== expectedVersion + 1) {
    throw serviceError(RECOVERY_BLOB_ERROR, '恢复记录版本必须递增 1');
  }
  const normalizedScope = normalizeEncryptionScope(scope || userId);
  let masterKeyBase64;
  if (expectedVersion === 0) {
    masterKeyBase64 =
      (await peekMasterKeyBase64(normalizedScope)) ||
      (await getMasterKeyBase64(normalizedScope));
  } else {
    masterKeyBase64 = await peekMasterKeyBase64(normalizedScope);
    if (!masterKeyBase64) {
      throw serviceError(
        NOTE_KEY_UNAVAILABLE,
        '本设备未持有笔记密钥，无法重新生成恢复码，请先恢复密钥',
      );
    }
  }
  const { code, secretBytes } = await createRecoveryCode({
    secretBase64: recoverySecretBase64,
  });
  const recovery = await sealRecoveryBlob({
    masterKeyBase64,
    userId,
    version: targetVersion,
    recoverySecretBytes: secretBytes,
  });
  return {
    recoveryCode: code,
    recovery,
    expectedVersion,
    version: targetVersion,
    keyId: recovery.key_id,
  };
};

/** 上传已确认保存的恢复记录；版本冲突等错误原样抛给调用方。 */
export const commitRecovery = async ({ recovery, expectedVersion }) => {
  assertValidRecoveryBlob(recovery);
  const saved = await saveRecoveryRecord({ recovery, expectedVersion });
  return saved;
};

/**
 * 用恢复码恢复主密钥并写入本机 Keychain/Keystore。
 * 本机已有不同 key_id 的密钥时拒绝覆盖（RECOVERY_KEY_CONFLICT）。
 */
export const restoreMasterKey = async ({
  code,
  userId,
  scope,
  record,
}) => {
  if (typeof userId !== 'string' || !userId) {
    throw serviceError(RECOVERY_BLOB_ERROR, '未获取到当前用户');
  }
  const parsed = await parseRecoveryCode(code);
  const resolvedRecord = record || (await fetchRecoveryRecord());
  if (!resolvedRecord || !resolvedRecord.recovery) {
    throw serviceError(
      RECOVERY_NOT_REGISTERED,
      '该账号尚未设置恢复码',
    );
  }
  const opened = await openRecoveryBlob({
    blob: resolvedRecord.recovery,
    userId,
    recoverySecretBytes: parsed.bytes,
  });
  const normalizedScope = normalizeEncryptionScope(scope || userId);
  const existingKey = await peekMasterKeyBase64(normalizedScope);
  if (existingKey) {
    const existingKeyId = await computeNoteKeyId(existingKey);
    if (existingKeyId === opened.keyId) {
      return {
        restored: false,
        alreadyPresent: true,
        keyId: opened.keyId,
        version: opened.version,
      };
    }
    throw serviceError(
      RECOVERY_KEY_CONFLICT,
      '本设备已有另一把笔记密钥，拒绝覆盖；请确认后再处理',
    );
  }
  await setMasterKeyBase64(normalizedScope, opened.masterKeyBase64);
  return {
    restored: true,
    alreadyPresent: false,
    keyId: opened.keyId,
    version: opened.version,
  };
};
