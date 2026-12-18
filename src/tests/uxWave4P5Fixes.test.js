/**
 * Wave 4 批次 5 契约（AUD-G-011）：百度 AI 密钥不得再明文写入 Realm。
 */
const fs = require('fs');
const path = require('path');

const read = relativePath =>
  fs.readFileSync(path.resolve(__dirname, relativePath), 'utf8');

describe('百度 AI 密钥安全存储契约（AUD-G-011）', () => {
  test('密钥存储模块只暴露 Keychain 读写与无密钥引用标记', () => {
    const helper = read('../services/ai/baiduKeyStorage.js');
    expect(helper).toContain('secureStorage.setItem');
    expect(helper).toContain('secureStorage.getItem');
    expect(helper).toContain('secureStorage.removeItem');
    expect(helper).toContain("JSON.stringify({storage: 'keychain'})");
    expect(helper).not.toContain('realmService');
  });

  test('设置页只把引用标记写入 Realm，并迁移旧版明文', () => {
    const screen = read('../screens/settings/AIAssistantSettingsScreen.js');
    expect(screen).toContain('loadBaiduKeys');
    expect(screen).toContain('saveBaiduKeys');
    expect(screen).toContain('BAIDU_CONFIG_REFERENCE');
    expect(screen).toContain('已将百度 AI 密钥迁移到安全存储');
    // 旧实现在 Realm 的 JSON 里直接写两把密钥，必须不再出现。
    expect(screen).not.toContain('secretKey: baiduSecretKey.trim()');
    expect(screen).not.toContain('apiKey: baiduApiKey.trim()');
  });
});
