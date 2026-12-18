/**
 * 本地 Realm 数据库加密（NA-EXT-07 剩余项）。
 *
 * 设计目标：不覆盖、不删除正在使用的明文库，失败时可回退。
 * - 开启不在当前进程里直接换库，而是写一条 `pending-enable` 请求；下次冷启动
 *   `prepareRealmConfig` 在 RealmProvider 打开数据库之前执行迁移：
 *   打开当前明文库 -> `writeCopyTo` 到新加密文件 -> 关闭源库 -> 写 active 记录
 *   -> 返回加密路径给 Realm.open。原明文库原样保留，作为回退与人工恢复依据。
 * - 关闭同理：打开加密库 -> `writeCopyTo` 到新的明文文件 -> 写 active(plaintext)
 *   记录 -> 删除密钥与“已加密”标记；加密文件保留但不再使用。
 * - 只有 active 记录中的路径会被打开；`pending` 只影响下一次启动，避免应用运行中
 *   换库导致旧实例继续写明文。
 * - 密钥为 64 字节随机数，只存 Keychain（`com.zeroisle.realm.encryption`）；
 *   AsyncStorage 只存非敏感标记，用于 Keychain 不可用时阻止回退到旧明文库。
 *
 * 明确边界：密钥丢失后加密库不可恢复；本服务不做“猜密钥/绕过加密”。真实迁移
 * 需要真机验证，单元测试只覆盖编排与失败路径。
 */
import Realm from 'realm';
import * as Keychain from 'react-native-keychain';
import AsyncStorage from '@react-native-async-storage/async-storage';
import RNFS from 'react-native-fs';

export const REALM_ENCRYPTION_SERVICE = 'com.zeroisle.realm.encryption';
export const REALM_ENCRYPTION_MARKER_KEY = 'zeroisle_realm_encryption_active';
// 非敏感：仅记录当前 active 库的路径。解密后 Keychain 不可用时，用它避免误开
// 迁移前遗留的旧明文库（默认路径）而静默看到过期数据。
export const REALM_ACTIVE_PATH_KEY = 'zeroisle_realm_active_path';
export const REALM_ENCRYPTION_RECORD_VERSION = 1;
export const REALM_KEY_BYTES = 64;
export const ENCRYPTED_REALM_FILENAME = 'zeroislenotes_local.encrypted.realm';
export const PLAINTEXT_REALM_FILENAME = 'zeroislenotes_local.plaintext.realm';

const RECORD_STATUS = Object.freeze({
  PENDING_ENABLE: 'pending-enable',
  PENDING_DISABLE: 'pending-disable',
  ACTIVE: 'active',
});

const resolveDeps = (overrides = {}) => ({
  Realm: overrides.Realm || Realm,
  keychain: overrides.keychain || Keychain,
  storage: overrides.storage || AsyncStorage,
  fileSystem: overrides.fileSystem || RNFS,
  generateKeyBytes: overrides.generateKeyBytes || defaultGenerateKeyBytes,
});

const defaultGenerateKeyBytes = () => {
  const cryptoApi = typeof global !== 'undefined' ? global.crypto : null;
  if (!cryptoApi || typeof cryptoApi.getRandomValues !== 'function') {
    throw new Error('系统安全随机源不可用，无法生成 Realm 加密密钥');
  }
  const bytes = new Uint8Array(REALM_KEY_BYTES);
  cryptoApi.getRandomValues(bytes);
  return Array.from(bytes);
};

const isKeyValid = key =>
  Array.isArray(key) &&
  key.length === REALM_KEY_BYTES &&
  key.every(value => Number.isInteger(value) && value >= 0 && value <= 255);

const toKeyBytes = key => {
  if (!isKeyValid(key)) {
    throw new Error('Realm 加密密钥格式无效');
  }
  return Uint8Array.from(key);
};

const directoryOf = filePath => {
  const normalized = String(filePath || '');
  const index = Math.max(
    normalized.lastIndexOf('/'),
    normalized.lastIndexOf('\\'),
  );
  return index > 0 ? normalized.slice(0, index) : '';
};

const siblingPath = (sourcePath, filename) => {
  const directory = directoryOf(sourcePath);
  if (!directory) {
    throw new Error('无法解析 Realm 数据库目录');
  }
  return `${directory}/${filename}`;
};

const readRecord = async deps => {
  try {
    const credentials = await deps.keychain.getGenericPassword({
      service: REALM_ENCRYPTION_SERVICE,
    });
    if (!credentials || !credentials.password) {
      return {available: true, record: null};
    }
    let record;
    try {
      record = JSON.parse(credentials.password);
    } catch (error) {
      throw new Error('Realm 加密状态不是合法 JSON');
    }
    if (
      !record ||
      record.version !== REALM_ENCRYPTION_RECORD_VERSION ||
      !record.status
    ) {
      throw new Error('Realm 加密状态版本或字段无效');
    }
    return {available: true, record};
  } catch (error) {
    return {available: false, record: null, error};
  }
};

const writeRecord = async (record, deps) => {
  const payload = {
    ...record,
    version: REALM_ENCRYPTION_RECORD_VERSION,
    updatedAt: new Date().toISOString(),
  };
  await deps.keychain.setGenericPassword(
    'realm-encryption',
    JSON.stringify(payload),
    {
      service: REALM_ENCRYPTION_SERVICE,
      accessible: Keychain.ACCESSIBLE?.WHEN_UNLOCKED_THIS_DEVICE_ONLY,
    },
  );
  return payload;
};

const clearRecord = async deps => {
  try {
    await deps.keychain.resetGenericPassword({
      service: REALM_ENCRYPTION_SERVICE,
    });
  } catch {
    // 清理失败不应阻断取消请求；下次启用会覆盖旧记录。
  }
};

const readMarker = async deps => {
  try {
    return (await deps.storage.getItem(REALM_ENCRYPTION_MARKER_KEY)) === '1';
  } catch {
    return false;
  }
};

const setMarker = async (enabled, deps) => {
  try {
    if (enabled) {
      await deps.storage.setItem(REALM_ENCRYPTION_MARKER_KEY, '1');
    } else {
      await deps.storage.removeItem(REALM_ENCRYPTION_MARKER_KEY);
    }
  } catch (error) {
    console.warn('[RealmEncryption] 写入加密标记失败:', error);
  }
};

const readActivePath = async deps => {
  try {
    const value = await deps.storage.getItem(REALM_ACTIVE_PATH_KEY);
    return value ? String(value) : '';
  } catch {
    return '';
  }
};

const setActivePath = async (filePath, deps) => {
  try {
    if (filePath) {
      await deps.storage.setItem(REALM_ACTIVE_PATH_KEY, filePath);
    } else {
      await deps.storage.removeItem(REALM_ACTIVE_PATH_KEY);
    }
  } catch (error) {
    console.warn('[RealmEncryption] 写入当前数据库路径失败:', error);
  }
};

const removeIfExists = async (filePath, deps) => {
  try {
    if (await deps.fileSystem.exists(filePath)) {
      await deps.fileSystem.unlink(filePath);
    }
  } catch (error) {
    throw new Error(`无法清理旧的 Realm 副本: ${error?.message || error}`);
  }
};

const statusFromRecord = (record, available = true) => {
  if (!available) {
    return {
      available: false,
      state: 'unavailable',
      enabled: false,
      pending: false,
      error: '系统 Keychain 不可用，无法读取 Realm 加密状态',
    };
  }
  if (!record) {
    return {available: true, state: 'plaintext', enabled: false, pending: false};
  }
  if (record.status === RECORD_STATUS.PENDING_ENABLE) {
    return {
      available: true,
      state: 'pending-enable',
      enabled: false,
      pending: true,
      target: 'encrypted',
      lastError: record.lastError || '',
    };
  }
  if (record.status === RECORD_STATUS.PENDING_DISABLE) {
    return {
      available: true,
      state: 'pending-disable',
      enabled: true,
      pending: true,
      target: 'plaintext',
      lastError: record.lastError || '',
    };
  }
  if (record.status === RECORD_STATUS.ACTIVE && record.mode === 'encrypted') {
    return {
      available: true,
      state: 'encrypted',
      enabled: true,
      pending: false,
      target: 'encrypted',
      path: record.path || '',
    };
  }
  return {
    available: true,
    state: 'plaintext',
    enabled: false,
    pending: false,
    target: 'plaintext',
    path: record?.path || '',
  };
};

/** 读取当前加密状态，供设置页显示；不触发迁移。 */
export const getRealmEncryptionStatus = async (options = {}) => {
  const deps = resolveDeps(options);
  const {available, record, error} = await readRecord(deps);
  const status = statusFromRecord(record, available);
  return available ? status : {...status, error: error?.message || status.error};
};

/**
 * 请求在下次冷启动时加密本地库。当前进程不换库。
 * 返回最新状态；Keychain 写入失败会抛错，由设置页提示。
 */
export const requestRealmEncryption = async (options = {}) => {
  const deps = resolveDeps(options);
  const current = await readRecord(deps);
  if (!current.available) {
    throw new Error('系统 Keychain 不可用，无法安全管理 Realm 加密密钥');
  }
  if (current.record?.status === RECORD_STATUS.PENDING_ENABLE) {
    return statusFromRecord(current.record);
  }
  if (current.record?.status === RECORD_STATUS.PENDING_DISABLE) {
    throw new Error('已有待生效的解密操作，请先重启或取消该操作');
  }
  if (
    current.record?.status === RECORD_STATUS.ACTIVE &&
    current.record.mode === 'encrypted'
  ) {
    return statusFromRecord(current.record);
  }

  const key = deps.generateKeyBytes();
  if (!isKeyValid(key)) {
    throw new Error('生成的 Realm 加密密钥长度无效');
  }
  const previous =
    current.record?.status === RECORD_STATUS.ACTIVE ? current.record : null;
  const record = await writeRecord(
    {
      status: RECORD_STATUS.PENDING_ENABLE,
      key,
      previous,
      requestedAt: new Date().toISOString(),
    },
    deps,
  );
  await setMarker(true, deps);
  return statusFromRecord(record);
};

/**
 * 请求在下次冷启动时解密本地库。只允许从已加密状态发起。
 */
export const requestRealmDecryption = async (options = {}) => {
  const deps = resolveDeps(options);
  const current = await readRecord(deps);
  if (!current.available) {
    throw new Error('系统 Keychain 不可用，无法读取 Realm 加密密钥');
  }
  if (current.record?.status === RECORD_STATUS.PENDING_DISABLE) {
    return statusFromRecord(current.record);
  }
  if (current.record?.status === RECORD_STATUS.PENDING_ENABLE) {
    throw new Error('已有待生效的加密操作，请先重启或取消该操作');
  }
  if (
    current.record?.status !== RECORD_STATUS.ACTIVE ||
    current.record.mode !== 'encrypted' ||
    !isKeyValid(current.record.key)
  ) {
    throw new Error('当前本地数据库未加密，无需解密');
  }
  const record = await writeRecord(
    {
      status: RECORD_STATUS.PENDING_DISABLE,
      key: current.record.key,
      previous: current.record,
      requestedAt: new Date().toISOString(),
    },
    deps,
  );
  return statusFromRecord(record);
};

/** 取消尚未生效的加密/解密请求，恢复请求前的 active 记录。 */
export const cancelRealmEncryptionRequest = async (options = {}) => {
  const deps = resolveDeps(options);
  const current = await readRecord(deps);
  if (!current.available) {
    throw new Error('系统 Keychain 不可用，无法取消 Realm 加密请求');
  }
  if (
    current.record?.status !== RECORD_STATUS.PENDING_ENABLE &&
    current.record?.status !== RECORD_STATUS.PENDING_DISABLE
  ) {
    return statusFromRecord(current.record);
  }
  const previous = current.record.previous || null;
  if (previous) {
    await writeRecord(previous, deps);
  } else {
    await clearRecord(deps);
  }
  const stillEncrypted =
    previous?.status === RECORD_STATUS.ACTIVE && previous.mode === 'encrypted';
  await setMarker(stillEncrypted, deps);
  return statusFromRecord(previous);
};

const copyRealm = async (source, destinationPath, encryptionKey, deps) => {
  await removeIfExists(destinationPath, deps);
  const config = {
    schema: source.schema,
    schemaVersion: source.schemaVersion,
    path: destinationPath,
  };
  if (encryptionKey) {
    config.encryptionKey = toKeyBytes(encryptionKey);
  }
  source.writeCopyTo(config);
};

/**
 * 复制成功后先实际打开一次目标库，确认密钥/文件可用，再写 active 记录。
 * 否则损坏的副本会在下一次启动被当成 active 库，用户既打不开也无法自动重试。
 */
const verifyCopy = async (config, deps) => {
  const copy = await deps.Realm.open(config);
  try {
    if (typeof copy.schemaVersion !== 'number') {
      throw new Error('迁移后的数据库无法读取 schemaVersion');
    }
  } finally {
    if (copy && !copy.isClosed) {
      copy.close();
    }
  }
};

const runPendingEnable = async (baseConfig, record, deps) => {
  const sourceConfig = record.previous?.path
    ? {...baseConfig, path: record.previous.path}
    : {...baseConfig};
  const source = await deps.Realm.open(sourceConfig);
  let destinationPath;
  let sourcePath;
  try {
    sourcePath = source.path;
    destinationPath = siblingPath(sourcePath, ENCRYPTED_REALM_FILENAME);
    await copyRealm(source, destinationPath, record.key, deps);
  } finally {
    if (source && !source.isClosed) {
      source.close();
    }
  }
  await verifyCopy(
    {...baseConfig, path: destinationPath, encryptionKey: toKeyBytes(record.key)},
    deps,
  );
  const active = await writeRecord(
    {
      status: RECORD_STATUS.ACTIVE,
      mode: 'encrypted',
      key: record.key,
      path: destinationPath,
      plaintextPath: sourcePath,
      createdAt: new Date().toISOString(),
    },
    deps,
  );
  await setActivePath(active.path, deps);
  await setMarker(true, deps);
  return {...baseConfig, path: active.path, encryptionKey: toKeyBytes(active.key)};
};

const runPendingDisable = async (baseConfig, record, deps) => {
  const source = await deps.Realm.open({
    ...baseConfig,
    path: record.previous?.path || baseConfig.path,
    encryptionKey: toKeyBytes(record.key),
  });
  let destinationPath;
  try {
    destinationPath = siblingPath(source.path, PLAINTEXT_REALM_FILENAME);
    await copyRealm(source, destinationPath, null, deps);
  } finally {
    if (source && !source.isClosed) {
      source.close();
    }
  }
  await verifyCopy({...baseConfig, path: destinationPath}, deps);
  const active = await writeRecord(
    {
      status: RECORD_STATUS.ACTIVE,
      mode: 'plaintext',
      path: destinationPath,
      createdAt: new Date().toISOString(),
    },
    deps,
  );
  await setActivePath(active.path, deps);
  await setMarker(false, deps);
  return {...baseConfig, path: active.path};
};

/**
 * 在 Realm.open 之前解析实际路径与密钥。仅在这里执行 pending 迁移；
 * active 记录只返回路径，不复制数据。
 *
 * 迁移失败时保留 pending 与 lastError，并返回当前可用库（优先上一次 active），
 * 保证应用仍能启动；下次冷启动会重试。
 */
export const prepareRealmConfig = async (baseConfig, options = {}) => {
  const deps = resolveDeps(options);
  const {available, record, error} = await readRecord(deps);
  const activePath = await readActivePath(deps);
  if (!available) {
    const marker = await readMarker(deps);
    if (marker) {
      throw new Error(
        `本地数据库已加密，但无法读取系统密钥库：${error?.message || 'Keychain 不可用'}`,
      );
    }
    // 解密成功后 Keychain 可能暂时不可用；此时必须回到解密产物，而不是
    // 迁移前遗留的默认明文库（那会静默读到过期数据）。
    return activePath ? {...baseConfig, path: activePath} : {...baseConfig};
  }
  if (!record) {
    const marker = await readMarker(deps);
    if (marker) {
      throw new Error(
        '本地数据库已加密，但 Realm 加密状态记录丢失；已停止打开明文库，请恢复 Keychain 记录或从备份恢复',
      );
    }
    return activePath ? {...baseConfig, path: activePath} : {...baseConfig};
  }

  if (record.status === RECORD_STATUS.PENDING_ENABLE) {
    try {
      return await runPendingEnable(baseConfig, record, deps);
    } catch (migrationError) {
      console.error('[RealmEncryption] 加密迁移失败，继续使用原库:', migrationError);
      await writeRecord(
        {
          ...record,
          lastError: migrationError?.message || String(migrationError),
        },
        deps,
      ).catch(() => {});
      return {
        ...baseConfig,
        path: record.previous?.path || baseConfig.path,
      };
    }
  }

  if (record.status === RECORD_STATUS.PENDING_DISABLE) {
    try {
      return await runPendingDisable(baseConfig, record, deps);
    } catch (migrationError) {
      console.error('[RealmEncryption] 解密迁移失败，继续使用加密库:', migrationError);
      await writeRecord(
        {
          ...record,
          lastError: migrationError?.message || String(migrationError),
        },
        deps,
      ).catch(() => {});
      return {
        ...baseConfig,
        path: record.previous?.path || baseConfig.path,
        encryptionKey: toKeyBytes(record.key),
      };
    }
  }

  if (record.status === RECORD_STATUS.ACTIVE) {
    if (record.mode === 'encrypted') {
      return {
        ...baseConfig,
        path: record.path,
        encryptionKey: toKeyBytes(record.key),
      };
    }
    return {...baseConfig, path: record.path || baseConfig.path};
  }

  return {...baseConfig};
};

export default {
  REALM_ENCRYPTION_SERVICE,
  REALM_ENCRYPTION_MARKER_KEY,
  REALM_KEY_BYTES,
  getRealmEncryptionStatus,
  requestRealmEncryption,
  requestRealmDecryption,
  cancelRealmEncryptionRequest,
  prepareRealmConfig,
};
