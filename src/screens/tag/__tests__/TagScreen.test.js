/**
 * 标签管理页（NA-ORG-01）界面契约。
 *
 * 历史状态：TagScreen 导入不存在的 TagManager、且未注册路由。
 * 现在验证：列表按笔记标签统计、点击按「名称」进入 NoteList、创建/删除真实调用服务层。
 */
const React = require('react');
const { render, fireEvent, waitFor } = require('@testing-library/react-native');
const { Alert } = require('react-native');

jest.mock('../../../services/database/realmService', () => ({
  __esModule: true,
  default: { getRealm: jest.fn() },
}));
jest.mock('../../../services/offline/getNotes', () => ({
  resolveLocalOwnerId: jest.fn(async () => 'user-1'),
}));
jest.mock('../../../services/api/notesApi', () => ({
  __esModule: true,
  default: { updateNote: jest.fn(), getNoteCategories: jest.fn() },
}));
jest.mock('../../../services/api/tagApi', () => ({
  __esModule: true,
  default: { createTag: jest.fn(), deleteTag: jest.fn() },
}));
jest.mock('../../../services/notes/noteTags', () => ({
  fetchServerTagNameToId: jest.fn(async () => new Map()),
}));

const safeArea = require('react-native-safe-area-context');
safeArea.SafeAreaView = 'SafeAreaView';

// 让 FlatList 真正遍历 renderItem（全局 jestSetup 把它 mock 成字符串宿主）。
const mockRN = require('react-native');
mockRN.FlatList = ({ data = [], renderItem, keyExtractor, ...rest }) =>
  React.createElement(
    mockRN.View,
    rest,
    (data || []).map((item, index) =>
      React.createElement(
        React.Fragment,
        { key: keyExtractor ? String(keyExtractor(item, index)) : `row-${index}` },
        renderItem({ item, index, separators: {} }),
      ),
    ),
  );

const realmService = require('../../../services/database/realmService').default;
const notesApi = require('../../../services/api/notesApi').default;
const tagApi = require('../../../services/api/tagApi').default;
const TagScreen = require('../TagScreen').default;

const createRealm = ({ notes = [], tags = [] } = {}) => ({
  objects: jest.fn(schema => {
    const rows = schema === 'Note' ? notes : tags;
    return {
      filtered: jest.fn((query, ...args) => {
        // NA-ORG-11：删除父标签时只应重挂它的直接子标签。
        if (query.includes('parent_id == $0')) {
          return rows.filter(tag => String(tag.parent_id || '') === String(args[0]));
        }
        return rows;
      }),
    };
  }),
  write: jest.fn(fn => fn()),
  delete: jest.fn(),
});

describe('TagScreen', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    realmService.getRealm.mockResolvedValue(
      createRealm({
        notes: [{ _id: 'n1', tags: ['工作', '灵感'] }, { _id: 'n2', tags: ['工作'] }],
        tags: [
          { _id: 'tag-1', name: '工作', color: '#4CAF50', is_synced: true },
          { _id: 'tag-root', name: '项目', color: '#795548', is_synced: true },
          { _id: 'tag-child', name: '周报', color: '#607D8B', is_synced: true, parent_id: 'tag-root' },
        ],
      }),
    );
  });

  test('按笔记标签统计并展示数量', async () => {
    const { getByTestId, getByText } = render(<TagScreen navigation={{ navigate: jest.fn() }} />);

    await waitFor(() => expect(getByTestId('item.tags.工作')).toBeTruthy());
    expect(getByText('2 条笔记')).toBeTruthy();
    expect(getByTestId('item.tags.灵感')).toBeTruthy();
    expect(getByText('1 条笔记')).toBeTruthy();
  });

  test('点击标签按名称进入 NoteList（不是 UUID）', async () => {
    const navigate = jest.fn();
    const { getByTestId } = render(<TagScreen navigation={{ navigate }} />);

    await waitFor(() => expect(getByTestId('item.tags.工作')).toBeTruthy());
    fireEvent.press(getByTestId('item.tags.工作'));

    expect(navigate).toHaveBeenCalledWith('NoteList', {
      tag: '工作',
      tagName: '工作',
    });
  });

  test('创建标签调用服务层并刷新列表', async () => {
    tagApi.createTag.mockResolvedValue({ id: 'tag-new', name: '新标签' });
    const { getByTestId } = render(<TagScreen navigation={{ navigate: jest.fn() }} />);

    fireEvent.press(getByTestId('action.tags.create'));
    fireEvent.changeText(getByTestId('input.tags.name'), '新标签');
    fireEvent.press(getByTestId('action.tags.submit'));

    await waitFor(() => expect(tagApi.createTag).toHaveBeenCalledWith({ name: '新标签' }));
  });

  test('删除标签确认后从所有笔记移除并删除标签实体', async () => {
    notesApi.updateNote.mockResolvedValue({ success: true });
    tagApi.deleteTag.mockResolvedValue({ success: true });

    const { getByTestId } = render(<TagScreen navigation={{ navigate: jest.fn() }} />);
    await waitFor(() => expect(getByTestId('action.tags.delete.工作')).toBeTruthy());
    fireEvent.press(getByTestId('action.tags.delete.工作'));

    expect(Alert.alert).toHaveBeenCalled();
    const confirm = Alert.alert.mock.calls[0][2].find(button => button.text === '删除');
    await confirm.onPress();

    await waitFor(() =>
      expect(notesApi.updateNote).toHaveBeenCalledWith('n1', {
        tags: ['灵感'],
        is_synced: false,
      }),
    );
    expect(notesApi.updateNote).toHaveBeenCalledWith('n2', {
      tags: [],
      is_synced: false,
    });
  });

  test('多级标签按深度缩进并显示父标签名', async () => {
    const { getByTestId, getByText } = render(<TagScreen navigation={{ navigate: jest.fn() }} />);

    await waitFor(() => expect(getByTestId('item.tags.周报')).toBeTruthy());

    const flatten = style =>
      Array.isArray(style) ? Object.assign({}, ...style.filter(Boolean)) : style || {};
    expect(flatten(getByTestId('item.tags.项目').props.style).paddingLeft).toBe(12);
    expect(flatten(getByTestId('item.tags.周报').props.style).paddingLeft).toBe(30);
    expect(getByText(/位于「项目」/)).toBeTruthy();
  });

  test('创建子标签时把父标签 UUID 一并提交', async () => {
    tagApi.createTag.mockResolvedValue({ id: 'tag-new', name: '日报', parent: 'tag-root' });
    const { getByTestId } = render(<TagScreen navigation={{ navigate: jest.fn() }} />);

    await waitFor(() => expect(getByTestId('action.tags.create')).toBeTruthy());
    fireEvent.press(getByTestId('action.tags.create'));
    fireEvent.changeText(getByTestId('input.tags.name'), '日报');
    fireEvent.press(getByTestId('action.tags.parent.tag-root'));
    fireEvent.press(getByTestId('action.tags.submit'));

    await waitFor(() =>
      expect(tagApi.createTag).toHaveBeenCalledWith({ name: '日报', parent: 'tag-root' }),
    );
  });

  test('删除父标签时本地子标签提升到祖父级', async () => {
    notesApi.updateNote.mockResolvedValue({ success: true });
    tagApi.deleteTag.mockResolvedValue({ success: true });
    const child = { _id: 'tag-child', name: '周报', parent_id: 'tag-root', is_deleted: false };
    const realm = createRealm({
      notes: [],
      tags: [
        { _id: 'tag-root', name: '项目', is_deleted: false, parent_id: null },
        child,
      ],
    });
    realmService.getRealm.mockResolvedValue(realm);

    const { getByTestId } = render(<TagScreen navigation={{ navigate: jest.fn() }} />);
    await waitFor(() => expect(getByTestId('action.tags.delete.项目')).toBeTruthy());
    fireEvent.press(getByTestId('action.tags.delete.项目'));

    const confirm = Alert.alert.mock.calls[0][2].find(button => button.text === '删除');
    await confirm.onPress();

    await waitFor(() => expect(child.parent_id).toBe(null));
  });

  test('搜索无匹配时显示空态', async () => {
    const { getByTestId } = render(<TagScreen navigation={{ navigate: jest.fn() }} />);

    await waitFor(() => expect(getByTestId('input.tags.search')).toBeTruthy());
    fireEvent.changeText(getByTestId('input.tags.search'), '不存在的标签');

    await waitFor(() => expect(getByTestId('state.tags.empty')).toBeTruthy());
  });
});
