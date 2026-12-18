/**
 * 笔记加密恢复记录 API（NA-EXT-06 恢复设计，2026-12-18）。
 *
 * 真实后端契约（backend/notes/urls.py → views/recovery.py）：
 *   GET  /notes/recovery/   → {code:0, message, data:{recovery, version, created_at, updated_at}}
 *   PUT  /notes/recovery/   body {recovery:<blob>, expected_version:<int>}
 *
 * 服务端只保存无法解密的 recovery_blob；恢复码与 KEK 永远不随请求发送。
 */

import apiClient from './apiClient';
import unwrapResponse from './unwrapResponse';

export const RECOVERY_ENDPOINT = '/notes/recovery/';

const wrapError = error => {
  const status = error?.response?.status;
  const code =
    error?.code !== undefined && error?.code !== null
      ? error.code
      : status || 'API_ERROR';
  const message =
    (error && error.message) ||
    error?.response?.data?.message ||
    error?.response?.data?.detail ||
    '恢复记录请求失败';
  const wrapped = Object.assign(new Error(message), { code });
  if (status) {
    wrapped.status = status;
  }
  if (error && error.response) {
    wrapped.response = error.response;
  }
  return wrapped;
};

export const normalizeRecoveryRecord = payload => {
  const response = unwrapResponse(payload);
  const record =
    response && typeof response === 'object' && !Array.isArray(response)
      ? response
      : {};
  const version = Number.isInteger(record.version) ? record.version : 0;
  const recovery =
    record.recovery &&
    typeof record.recovery === 'object' &&
    !Array.isArray(record.recovery)
      ? record.recovery
      : null;
  return {
    recovery,
    version: recovery ? version : 0,
    createdAt: record.created_at || null,
    updatedAt: record.updated_at || null,
  };
};

/** 拉取当前用户自己的恢复记录；没有记录时 version=0、recovery=null。 */
export async function fetchRecoveryRecord() {
  try {
    const response = await apiClient.get(RECOVERY_ENDPOINT);
    return normalizeRecoveryRecord(response);
  } catch (error) {
    throw wrapError(error);
  }
}

/**
 * 创建或替换恢复记录。
 * @param {{recovery:Object, expectedVersion:number}} params
 */
export async function saveRecoveryRecord({ recovery, expectedVersion }) {
  if (!recovery || typeof recovery !== 'object' || Array.isArray(recovery)) {
    throw Object.assign(new Error('恢复记录无效'), { code: 'RECOVERY_BLOB_INVALID' });
  }
  if (!Number.isInteger(expectedVersion) || expectedVersion < 0) {
    throw Object.assign(new Error('恢复记录版本无效'), { code: 'RECOVERY_BLOB_INVALID' });
  }
  try {
    const response = await apiClient.put(RECOVERY_ENDPOINT, {
      recovery,
      expected_version: expectedVersion,
    });
    return normalizeRecoveryRecord(response);
  } catch (error) {
    throw wrapError(error);
  }
}

export default { fetchRecoveryRecord, saveRecoveryRecord, RECOVERY_ENDPOINT };
