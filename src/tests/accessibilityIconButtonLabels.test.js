/**
 * NA-UX-16：纯图标按钮无障碍角色/标签/状态门禁
 *
 * 1) 静态门禁：扫描 src/screens 与 src/components，Touchable* / Pressable
 *    若只包含图标（无文本、无 accessibilityLabel、未被 accessible={false}
 *    排除），则视为读屏不可用并判定失败。
 * 2) 行为抽检：TabBar 与 SearchBar 的图标按钮必须暴露 role/label/state。
 */
const fs = require('fs');
const path = require('path');
const parser = require('@babel/parser');
const traverse = require('@babel/traverse').default;
const React = require('react');
const { render } = require('@testing-library/react-native');

const ROOT = path.resolve(__dirname, '../..');
const SCAN_ROOTS = ['src/screens', 'src/components'];
const TOUCHABLES = new Set([
  'TouchableOpacity',
  'Pressable',
  'TouchableHighlight',
  'TouchableWithoutFeedback',
  'TouchableNativeFeedback',
]);
const ICON_NAMES = new Set([
  'Icon',
  'IconButton',
  'Image',
  'ImageBackground',
  'Svg',
  'SvgUri',
  'SvgXml',
  'FastImage',
  'MaterialIcons',
  'MaterialCommunityIcons',
  'FontAwesome',
  'FontAwesome5',
  'FontAwesome6',
  'Ionicons',
  'Feather',
  'AntDesign',
  'Entypo',
  'EvilIcons',
  'Foundation',
  'Octicons',
  'Zocial',
  'SimpleLineIcons',
  'createIconSet',
]);
const TEXT_NAMES = new Set(['Text', 'Typography', 'AppText', 'Label']);

function collectFiles(dir, out) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === '__tests__') {
      continue;
    }
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      collectFiles(full, out);
    } else if (/\.(js|jsx|ts|tsx)$/.test(entry.name)) {
      out.push(full);
    }
  }
}

function jsxName(node) {
  if (!node) {
    return '';
  }
  if (node.type === 'JSXIdentifier') {
    return node.name;
  }
  if (node.type === 'JSXMemberExpression') {
    return `${jsxName(node.object)}.${jsxName(node.property)}`;
  }
  return '';
}

function getAttr(opening, name) {
  return (opening.attributes || []).find(
    attr => attr.type === 'JSXAttribute' && attr.name && attr.name.name === name,
  );
}

function descendants(node) {
  const out = [];
  if (!node) {
    return out;
  }
  const stack = [...(node.children || [])];
  while (stack.length) {
    const child = stack.shift();
    if (!child) {
      continue;
    }
    if (child.type === 'JSXElement') {
      out.push(child);
    }
    if (child.type === 'JSXElement' || child.type === 'JSXFragment') {
      stack.push(...(child.children || []));
    } else if (child.type === 'JSXExpressionContainer') {
      const expr = child.expression;
      if (expr && expr.type === 'JSXElement') {
        out.push(expr);
        stack.push(...(expr.children || []));
      } else if (expr && expr.type === 'JSXFragment') {
        stack.push(...(expr.children || []));
      }
    }
  }
  return out;
}

function findUnlabeledIconButtons(file) {
  const code = fs.readFileSync(file, 'utf8');
  const ast = parser.parse(code, {
    sourceType: 'module',
    plugins: [
      'jsx',
      'typescript',
      'classProperties',
      'objectRestSpread',
      'optionalChaining',
      'nullishCoalescingOperator',
      'decorators-legacy',
    ],
  });
  const hits = [];
  traverse(ast, {
    JSXOpeningElement(pathNode) {
      const opening = pathNode.node;
      const tag = jsxName(opening.name);
      if (!TOUCHABLES.has(tag)) {
        return;
      }
      if (getAttr(opening, 'accessibilityLabel')) {
        return;
      }
      const accessible = getAttr(opening, 'accessible');
      if (
        accessible &&
        accessible.value &&
        accessible.value.type === 'JSXExpressionContainer' &&
        accessible.value.expression.type === 'BooleanLiteral' &&
        accessible.value.expression.value === false
      ) {
        return;
      }
      if ((opening.attributes || []).some(a => a.type === 'JSXSpreadAttribute')) {
        return;
      }
      const kids = descendants(pathNode.parent ? pathNode.parent.node : opening);
      const hasText = kids.some(k =>
        TEXT_NAMES.has(jsxName(k.openingElement.name)),
      );
      const hasIcon = kids.some(k =>
        ICON_NAMES.has(jsxName(k.openingElement.name)),
      );
      if (!hasText && hasIcon) {
        hits.push({ file, line: opening.loc.start.line, tag });
      }
    },
  });
  return hits;
}

describe('NA-UX-16 纯图标按钮无障碍门禁', () => {
  test('所有纯图标按钮都提供 accessibilityLabel', () => {
    const files = [];
    for (const rel of SCAN_ROOTS) {
      collectFiles(path.join(ROOT, rel), files);
    }
    const violations = files.flatMap(findUnlabeledIconButtons);
    const detail = violations
      .map(v => `${path.relative(ROOT, v.file)}:${v.line} (${v.tag})`)
      .join('\n');
    expect(detail).toBe('');
  });

  test('TabBar 标签暴露 tab 角色、标签与选中状态', () => {
    const TabBar = require('../components/Layout/TabBar').default;
    const tabs = [
      { key: 'notes', label: '笔记', icon: 'description' },
      { key: 'settings', label: '设置', icon: 'settings' },
    ];
    const { getByLabelText } = render(
      React.createElement(TabBar, {
        tabs,
        activeTab: 'notes',
        onTabPress: jest.fn(),
      }),
    );
    const active = getByLabelText('笔记');
    expect(active.props.accessibilityRole).toBe('tab');
    expect(active.props.accessibilityState).toEqual({ selected: true });
    expect(getByLabelText('设置').props.accessibilityState).toEqual({
      selected: false,
    });
  });

  test('SearchBar 清除按钮暴露 label 且可点击', () => {
    const SearchBar = require('../components/common/SearchBar').default;
    const onChangeText = jest.fn();
    const { getByLabelText } = render(
      React.createElement(SearchBar, { value: '测试', onChangeText }),
    );
    const clear = getByLabelText('清除搜索内容');
    expect(clear.props.accessibilityRole).toBe('button');
    clear.props.onPress();
    expect(onChangeText).toHaveBeenCalledWith('');
  });
});
