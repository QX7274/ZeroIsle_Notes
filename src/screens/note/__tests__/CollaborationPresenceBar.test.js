/**
 * 远端协作者光标条（NA-EXT-10）：
 * - 只有连接且有远端协作者时才占布局；
 * - 展示用户名、行列/选中字数，过滤自己；
 * - 无障碍标签包含协作者与位置。
 */
const React = require('react');
const {render} = require('@testing-library/react-native');

jest.mock('../../../context/ThemeContext', () => ({
  useTheme: () => ({
    theme: {
      colors: {
        background: '#FFFFFF',
        card: '#F5F5F5',
        surface: '#FFFFFF',
        text: '#111111',
        textSecondary: '#666666',
        primary: '#2563EB',
        border: '#DDDDDD',
      },
    },
    isDarkMode: false,
  }),
}));

const CollaborationPresenceBar =
  require('../components/CollaborationPresenceBar').default;

const mount = (props = {}) =>
  render(
    React.createElement(CollaborationPresenceBar, {
      visible: true,
      collaborators: {},
      cursors: {},
      selections: {},
      content: '',
      selfName: 'alice',
      ...props,
    }),
  );

describe('CollaborationPresenceBar', () => {
  test('未连接或无远端协作者时不渲染', () => {
    expect(mount({visible: false}).queryByTestId(
      'state.noteEditor.collaboration.presence',
    )).toBeNull();
    expect(mount().queryByTestId(
      'state.noteEditor.collaboration.presence',
    )).toBeNull();
  });

  test('展示远端行列与选中字数，并过滤自己', () => {
    const {getByTestId, queryByTestId} = mount({
      collaborators: {
        mongoAlice: {username: 'alice'},
        mongoBob: {username: 'bob', color: '#FF0000'},
        mongoCarol: {username: 'carol'},
      },
      cursors: {mongoBob: {line: 3, column: 4}},
      selections: {mongoCarol: {start: 2, end: 8}},
      content: '第一行\n第二行内容',
    });

    expect(
      getByTestId('state.noteEditor.collaboration.presence'),
    ).toBeTruthy();
    expect(queryByTestId('item.collaborationPresence.mongoAlice')).toBeNull();

    expect(
      getByTestId('item.collaborationPresence.mongoBob').props
        .accessibilityLabel,
    ).toBe('协作者 bob，第 3 行 · 第 4 列');
    expect(
      getByTestId('item.collaborationPresence.mongoCarol').props
        .accessibilityLabel,
    ).toBe('协作者 carol，第 2 行 · 选中 6 字');
  });

  test('只有选区偏移时从正文派生行号', () => {
    const {getByTestId} = mount({
      collaborators: {u2: {username: 'bob'}},
      selections: {u2: {start: 0, end: 6}},
      content: '一二三四五\n六七八',
    });

    expect(
      getByTestId('item.collaborationPresence.u2').props.accessibilityLabel,
    ).toBe('协作者 bob，第 2 行 · 选中 6 字');
  });
});
