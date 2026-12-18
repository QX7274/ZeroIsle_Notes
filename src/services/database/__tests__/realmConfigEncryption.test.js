/**
 * NA-EXT-07：RealmProvider 打开数据库前必须先经过加密状态解析。
 *
 * 这里锁定接线本身：`openRealm` 必须把 `prepareRealmConfig` 的返回值原样交给
 * `Realm.open`，而不是继续使用 `getRealmConfig()` 的默认明文路径；解析失败时
 * 不得打开任何库（尤其不能回退明文库）。
 */
jest.mock('../../security/realmEncryptionService', () => ({
  prepareRealmConfig: jest.fn(),
}));

import Realm from 'realm';
import {prepareRealmConfig} from '../../security/realmEncryptionService';
import {openRealm} from '../realmConfig';

describe('openRealm 与 Realm 加密接线', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    // 全局 jestSetup 的 Realm 桩没有把 open 包成 jest.fn，这里显式替换以便断言。
    Realm.open = jest.fn(async () => new Realm());
  });

  test('使用 prepareRealmConfig 返回的加密配置打开 Realm', async () => {
    const prepared = {
      path: '/docs/zeroislenotes_local.encrypted.realm',
      schema: [],
      schemaVersion: 26,
      encryptionKey: new Uint8Array(64),
    };
    prepareRealmConfig.mockResolvedValue(prepared);

    const realm = await openRealm();

    expect(prepareRealmConfig).toHaveBeenCalledTimes(1);
    expect(prepareRealmConfig.mock.calls[0][0]).toMatchObject({
      path: 'zeroislenotes_local.realm',
      schemaVersion: 26,
    });
    expect(Realm.open).toHaveBeenCalledWith(prepared);
    expect(realm).toBeInstanceOf(Realm);
  });

  test('未加密时仍按 prepareRealmConfig 返回的默认配置打开', async () => {
    const prepared = {
      path: 'zeroislenotes_local.realm',
      schema: [],
      schemaVersion: 26,
    };
    prepareRealmConfig.mockResolvedValue(prepared);

    await openRealm();

    expect(Realm.open).toHaveBeenCalledWith(prepared);
    expect(Realm.open.mock.calls[0][0].encryptionKey).toBeUndefined();
  });

  test('加密状态解析失败时不打开数据库并向上抛出', async () => {
    prepareRealmConfig.mockRejectedValue(
      new Error('本地数据库已加密，但无法读取系统密钥库'),
    );

    await expect(openRealm()).rejects.toThrow('无法读取系统密钥库');
    expect(Realm.open).not.toHaveBeenCalled();
  });
});
