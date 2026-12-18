/**
 * NA-UX-08：笔记域主题硬编码静态门禁。
 *
 * 暗色模式下最常见的问题是「白色前景/白色卡片底」被写死在 StyleSheet 里，
 * 主题切换后对比度丢失。这里扫描笔记与首页域源码，要求：
 * 1. 不允许出现没有主题回落的 `color: '#FFFFFF'`；
 * 2. `backgroundColor` 的纯白只允许出现在纸张预览（样式色板、分页纸张）；
 * 3. 历史浅色 diff/纸张色只允许作为主题回落（含 `||`）或纸张色板。
 *
 * 运行时颜色由 DiffView / NoteStyleModal / VersionHistoryDrawer /
 * emptyErrorStateTheme 等行为测试覆盖，本条只防回归。
 */
const fs = require('fs');
const path = require('path');

const REPO_ROOT = path.resolve(__dirname, '../..');

const SCAN_DIRS = [
  'src/screens/note',
  'src/components/note',
  'src/components/home',
];

const EXTRA_FILES = ['src/components/common/EmptyState.js'];

const walk = relativeDir => {
  const absolute = path.join(REPO_ROOT, relativeDir);
  return fs.readdirSync(absolute, { withFileTypes: true }).flatMap(entry => {
    const relative = path.join(relativeDir, entry.name);
    if (entry.isDirectory()) {
      return entry.name === '__tests__' ? [] : walk(relative);
    }
    return entry.name.endsWith('.js') ? [relative] : [];
  });
};

const sourceFiles = [
  ...SCAN_DIRS.flatMap(walk),
  ...EXTRA_FILES.map(file => path.normalize(file)),
];

// 纸张预览必须保留真实纸色，否则色板与缩略图会失真。
const BACKGROUND_WHITE_ALLOWLIST = new Set([
  'src/components/note/NoteStyleModal.js',
  'src/components/note/PagedNotePageManager.js',
]);

const LIGHT_PRESET_ALLOWLIST = new Set([
  'src/components/note/NoteStyleModal.js',
]);

const WHITE_FOREGROUND = /\bcolor:\s*'(?:#FFFFFF|#FFF|#fff)'/;
const WHITE_BACKGROUND =
  /\bbackgroundColor:\s*'(?:#FFFFFF|#FFF|#fff|rgba\(255,\s*255,\s*255[^']*)'/;
const LIGHT_PRESET =
  /(?:color|backgroundColor|borderColor|borderTopColor|borderBottomColor):\s*'(?:#FEF2F2|#E6FFED|#FFECEC|#FFF8DC)'/;

const stripComment = line => line.split('//')[0];

const findOffenders = (pattern, allowlist) => {
  const offenders = [];
  sourceFiles.forEach(file => {
    const source = fs.readFileSync(path.join(REPO_ROOT, file), 'utf8');
    source.split('\n').forEach((line, index) => {
      const code = stripComment(line);
      if (!code || code.includes('||')) {
        return;
      }
      if (pattern.test(code) && !allowlist.has(file)) {
        offenders.push(`${file}:${index + 1}: ${line.trim()}`);
      }
    });
  });
  return offenders;
};

describe('NA-UX-08 笔记域主题硬编码门禁', () => {
  test('主题切换后不再有写死的白色前景', () => {
    expect(findOffenders(WHITE_FOREGROUND, new Set())).toEqual([]);
  });

  test('纯白背景只允许用于纸张预览', () => {
    expect(findOffenders(WHITE_BACKGROUND, BACKGROUND_WHITE_ALLOWLIST)).toEqual(
      [],
    );
  });

  test('浅色 diff/纸张色只允许作为主题回落或纸张色板', () => {
    expect(findOffenders(LIGHT_PRESET, LIGHT_PRESET_ALLOWLIST)).toEqual([]);
  });

  test('EmptyState 按钮前景使用主题 onPrimary 回落', () => {
    const source = fs.readFileSync(
      path.join(REPO_ROOT, 'src/components/common/EmptyState.js'),
      'utf8',
    );
    expect(source).toContain("onPrimary: themeColors?.onPrimary || '#FFFFFF'");
  });
});
