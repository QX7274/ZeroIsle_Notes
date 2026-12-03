/**
 * 离线队列 / 同步信息 schema 单一来源守护（RISK-SYNC-005）
 *
 * 背景：仓库里曾同时存在 4 套口径 ——
 *  1. 运行时注册的 `services/database/realmModels.js` 内联 SyncInfo（无 completed_at）；
 *  2. `schemas/syncInfoSchema.js`（字段完全不同：last_sync_time/last_sync_status/metadata）；
 *  3. `models/SyncModels.js`（type/collection/document_id/is_synced/last_error/server_response）；
 *  4. `models/SyncInfo.js` 类 schema（last_sync_attempt/version/conflict_resolution）。
 * 结果是「同一张表两套口径」：写入方按 A 写、读取方按 B 读，真机上直接抛字段错误或静默丢数据。
 *
 * 本测试把单一来源与写入契约固定下来。
 */

const fs = require('fs');
const path = require('path');

const SRC = path.resolve(__dirname, '../..');
const ROOT = path.resolve(SRC, '..');

const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

const collectSourceFiles = (dir) => {
  const results = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === 'node_modules' || entry.name === '__tests__' || entry.name === '__mocks__') {continue;}
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {results.push(...collectSourceFiles(full));}
    else if (entry.isFile() && full.endsWith('.js')) {results.push(full);}
  }
  return results;
};

const SCHEMA_NAME_DECL = /name:\s*['"](SyncInfo|OfflineQueue)['"]/;

describe('离线队列 / 同步信息 schema 单一来源（RISK-SYNC-005）', () => {
  it('schema 名称只在 schemas/ 下声明（realmModels 只允许再导出）', () => {
    const offenders = [];
    for (const file of collectSourceFiles(SRC)) {
      const rel = path.relative(SRC, file);
      if (rel.startsWith('schemas/')) {continue;}
      const source = read(`src/${rel}`);
      if (SCHEMA_NAME_DECL.test(source)) {
        offenders.push(`src/${rel}`);
      }
    }
    expect(offenders).toEqual([]);
  });

  it('models/SyncModels.js 只再导出 canonical schema，不再自带字段定义', () => {
    const source = read('src/models/SyncModels.js');
    // 只检查「字段声明」形态（prop:），注释里可以出现历史字段名作为说明。
    expect(source).not.toMatch(/is_synced\s*:/);
    expect(source).not.toMatch(/server_response\s*:/);
    expect(source).not.toMatch(/last_error\s*:/);
    expect(source).not.toMatch(/properties\s*:/);
    expect(source).toMatch(/schemas\/offlineQueueSchema/);
    expect(source).toMatch(/schemas\/syncInfoSchema/);
  });

  it('models/OfflineQueue.js 与 models/SyncInfo.js 复用 canonical schema', () => {
    expect(read('src/models/OfflineQueue.js')).toMatch(/static schema = OfflineQueueSchema/);
    expect(read('src/models/SyncInfo.js')).toMatch(/static schema = SyncInfoSchema/);
  });

  it('canonical SyncInfo 声明 completed_at（同步成功写入的字段）', () => {
    expect(read('src/schemas/syncInfoSchema.js')).toMatch(/completed_at/);
  });

  it('所有 realm.create(\'OfflineQueue\') 写入都带主键与 canonical 字段', () => {
    const offenders = [];
    for (const file of collectSourceFiles(SRC)) {
      const rel = path.relative(SRC, file);
      const source = read(`src/${rel}`);
      // 只检查内联对象字面量写入；`realm.create('OfflineQueue', someVar)` 由变量定义处守护。
      const matcher = /realm\.create\(\s*'OfflineQueue'\s*,\s*\{/g;
      let match = matcher.exec(source);
      while (match) {
        const block = source.slice(match.index, match.index + 1200);
        const end = block.indexOf('\n      });');
        const slice = end > 0 ? block.slice(0, end) : block;
        const missing = [];
        if (!/_id\s*:/.test(slice)) {missing.push('_id');}
        if (!/entity_type\s*:/.test(slice)) {missing.push('entity_type');}
        if (!/(operation\s*:|\boperation\s*,)/.test(slice)) {missing.push('operation');}
        if (!/(status\s*:|\bstatus\s*,)/.test(slice)) {missing.push('status');}
        if (missing.length > 0) {
          offenders.push(`src/${rel}: 缺少 ${missing.join(',')}`);
        }
        match = matcher.exec(source);
      }
    }
    expect(offenders).toEqual([]);
  });

  it('OfflineQueue 不得再写废弃字段 synced_at', () => {
    const offenders = [];
    for (const file of collectSourceFiles(SRC)) {
      const rel = path.relative(SRC, file);
      const source = read(`src/${rel}`);
      // 只看 OfflineQueue 队列项的写入（item/target/queue.synced_at 之类的变量赋值），
      // SyncInfo 的 synced_at 是 canonical 字段，不在本规则范围内。
      if (/realmService\.update\(\s*'OfflineQueue'[\s\S]{0,400}?synced_at:/.test(source)) {
        offenders.push(`src/${rel}: update(OfflineQueue) 使用 synced_at`);
      }
      if (/realm\.create\(\s*'OfflineQueue'[\s\S]{0,900}?synced_at:/.test(source)) {
        offenders.push(`src/${rel}: create(OfflineQueue) 使用 synced_at`);
      }
    }
    expect(offenders).toEqual([]);
  });

  it('realmService 只使用 canonical SyncInfo 集合名（不得再出现 sync_info）', () => {
    // 仅约束 Realm 侧（realmService.*）。Mongo 侧集合名由后端定义，不在本守护范围。
    const offenders = [];
    for (const file of collectSourceFiles(path.join(SRC, 'services'))) {
      const rel = path.relative(SRC, file);
      const source = read(`src/${rel}`);
      if (/realmService\.(findOne|find|create|update|objects)\(\s*['"]sync_info['"]/.test(source)) {
        offenders.push(`src/${rel}`);
      }
    }
    expect(offenders).toEqual([]);
  });
});
