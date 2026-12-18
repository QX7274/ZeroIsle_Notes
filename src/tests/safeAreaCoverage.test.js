/**
 * NA-UX-21：主屏安全区静态门禁。
 *
 * react-native 的 SafeAreaView 只在 iOS 生效，Android 状态栏/挖孔仍会遮挡；
 * 主屏必须使用 react-native-safe-area-context，或由 ViewerLayout 统一处理。
 * 这些断言只做源码级回归，运行时 inset 行为由 GroupDetailScreen.safeArea 与
 * viewerLayoutSafeArea 两条测试覆盖。
 */
const fs = require('fs');
const path = require('path');

const SCREENS_DIR = path.resolve(__dirname, '../screens');

const walk = dir =>
  fs.readdirSync(dir, { withFileTypes: true }).flatMap(entry => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      return entry.name === '__tests__' || entry.name === 'components'
        ? []
        : walk(full);
    }
    return entry.name.endsWith('.js') ? [full] : [];
  });

const read = file => fs.readFileSync(file, 'utf8');

// react-native 的导入可能是多行；用 import 语句边界（分号）判断，
// 不能跨过下一条 import，否则会把 safe-area-context 的 SafeAreaView 误判进来。
const importsSafeAreaViewFromReactNative = source =>
  (
    source.match(/^import\s+[^;]*?from\s*['"]react-native['"]\s*;/gm) || []
  ).some(block => /\bSafeAreaView\b/.test(block));

const screenFiles = walk(SCREENS_DIR);

// 这些页面由 ViewerLayout 统一让出状态栏，自身不直接接 safe-area-context。
const VIEWER_LAYOUT_SCREENS = new Set([
  'note/CardNoteScreen.js',
  'note/SkiaPagedCanvasScreenNative.js',
  'viewers/MarkdownViewer.js',
]);

describe('NA-UX-21 主屏安全区覆盖', () => {
  test('主屏不再从 react-native 导入只对 iOS 生效的 SafeAreaView', () => {
    const offenders = screenFiles
      .filter(file => importsSafeAreaViewFromReactNative(read(file)))
      .map(file => path.relative(SCREENS_DIR, file));
    expect(offenders).toEqual([]);
  });

  test('首页使用 safe-area-context，并避免与底部 TabBar 重复留白', () => {
    const home = read(path.join(SCREENS_DIR, 'common/HomeScreen.js'));
    expect(home).toMatch(
      /import\s*\{\s*SafeAreaView\s*\}\s*from\s*'react-native-safe-area-context'/,
    );
    expect(home).toContain("edges={['top', 'left', 'right']}");
  });

  test('带自绘头部的主屏都已接安全区或由 ViewerLayout 统一处理', () => {
    const uncovered = screenFiles
      .filter(file => !VIEWER_LAYOUT_SCREENS.has(path.relative(SCREENS_DIR, file)))
      .map(file => ({ file, source: read(file) }))
      .filter(
        ({ source }) =>
          !source.includes('safe-area-context') &&
          !source.includes('withHorizontalSafeArea'),
      )
      .filter(({ source }) => /header(Bar)?\s*:\s*\{/.test(source))
      .map(({ file }) => path.relative(SCREENS_DIR, file));
    expect(uncovered).toEqual([]);
  });

  test('仅处理顶部 inset 的主屏已接入横向安全区', () => {
    const uncovered = screenFiles
      .map(file => ({ file, source: read(file) }))
      .filter(({ source }) => /insets\??\.top/.test(source))
      .filter(
        ({ source }) =>
          !source.includes('SafeAreaView') &&
          !source.includes('withHorizontalSafeArea'),
      )
      .map(({ file }) => path.relative(SCREENS_DIR, file));
    expect(uncovered).toEqual([]);
  });
});
