/**
 * 导航可达性守护（RISK-NAV-001）
 *
 * 背景：`src/navigation/MainNavigator.js` 从未被 App 渲染，却登记了 NoteEditor/NoteList/
 * NoteDetail 等路由，导致真实代码 `navigation.navigate('NoteDetail', ...)` 在运行时静默落空。
 * 该文件已删除，本测试把「已登记路由」和「真实调用点」两侧固定下来：
 * 1. 未渲染导航器不得回归；
 * 2. 关键路由必须在 AppNavigator 中登记；
 * 3. 代码里出现的字面量 navigate 目标必须能在某个导航器里找到同名路由。
 */

const fs = require('fs');
const path = require('path');

const NAV_DIR = path.resolve(__dirname, '..');
const SRC_DIR = path.resolve(__dirname, '../..');

const readFile = (filePath) => fs.readFileSync(filePath, 'utf8');

/** 递归收集 src 下所有 .js（跳过测试与 mock） */
const collectSourceFiles = (dir) => {
  const results = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === 'node_modules' || entry.name === '__tests__' || entry.name === '__mocks__') {
      continue;
    }
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...collectSourceFiles(fullPath));
    } else if (entry.isFile() && fullPath.endsWith('.js')) {
      results.push(fullPath);
    }
  }
  return results;
};

const registeredRouteNames = () => {
  const names = new Set();
  // AUD-G-014：只扫描真实被 App 渲染的导航器，避免未挂载文件里的路由
  // 把「实际不可达」的路由伪装成已注册。
  const renderedNavigators = [
    'AppNavigator.js',
    'AuthNavigator.js',
    'SettingsNavigator.js',
    'ReminderNavigator.js',
    'GroupsNavigator.js',
  ];
  for (const entry of renderedNavigators) {
    const source = readFile(path.join(NAV_DIR, entry));
    const matcher = /name="([A-Za-z_][A-Za-z0-9_]*)"/g;
    let match = matcher.exec(source);
    while (match) {
      names.add(match[1]);
      match = matcher.exec(source);
    }
  }
  return names;
};

const literalNavigateTargets = () => {
  const targets = new Map();
  for (const filePath of collectSourceFiles(SRC_DIR)) {
    const source = readFile(filePath);
    const matcher = /navigate\(\s*'([A-Za-z_][A-Za-z0-9_]*)'/g;
    let match = matcher.exec(source);
    while (match) {
      if (!targets.has(match[1])) {
        targets.set(match[1], path.relative(SRC_DIR, filePath));
      }
      match = matcher.exec(source);
    }
  }
  return targets;
};

describe('导航可达性（RISK-NAV-001）', () => {
  it('未被渲染的 MainNavigator 不得回归', () => {
    expect(fs.existsSync(path.join(NAV_DIR, 'MainNavigator.js'))).toBe(false);
    // AUD-G-014：知识库路由已由 SettingsNavigator 登记，孤儿 KnowledgeNavigator 已删除。
    expect(fs.existsSync(path.join(NAV_DIR, 'KnowledgeNavigator.js'))).toBe(false);

    const barrel = readFile(path.join(NAV_DIR, 'index.js'));
    expect(barrel).not.toMatch(/MainNavigator|KnowledgeNavigator/);
  });

  it('AppNavigator 必须登记关键笔记路由', () => {
    const appNavigator = readFile(path.join(NAV_DIR, 'AppNavigator.js'));
    for (const routeName of ['Home', 'NoteEditor', 'NoteList', 'TagNotes', 'FluidPagedNote', 'CardNote', 'Search', 'NoteComments']) {
      expect(appNavigator).toContain(`name="${routeName}"`);
    }
  });

  it('NA-SEARCH-07：搜索首页有可达入口', () => {
    const appNavigator = readFile(path.join(NAV_DIR, 'AppNavigator.js'));
    expect(appNavigator).toContain('SearchScreen');
    expect(appNavigator).toContain('component={SearchScreen}');

    const home = readFile(path.resolve(SRC_DIR, 'screens/common/HomeScreen.js'));
    expect(home).toContain('testID="entry.home.search"');
    expect(home).toContain("guardQuickNavigate('Search')");
  });

  it('字面量 navigate 目标必须能在导航器中找到同名路由', () => {
    const registered = registeredRouteNames();
    const targets = literalNavigateTargets();
    expect(targets.size).toBeGreaterThan(0);

    const missing = [];
    for (const [target, sourceFile] of targets) {
      if (!registered.has(target)) {
        missing.push(`${target} (${sourceFile})`);
      }
    }

    expect(missing).toEqual([]);
  });
});
