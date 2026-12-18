/**
 * 笔记组织面板（NA-ORG-02/07）：标签 + 分类保存契约。
 */
const React = require('react');
const { render, fireEvent, waitFor } = require('@testing-library/react-native');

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

let mockServerCategories = [];
jest.mock('react-redux', () => {
  // useDispatch 必须是稳定引用：每次返回新的 jest.fn() 会让组件里的
  // [..., dispatch] effect 每次渲染都重跑，测试直接死循环。
  const dispatch = jest.fn();
  return {
    useDispatch: () => dispatch,
    useSelector: () => mockServerCategories,
  };
});
jest.mock('../../../services/database/realmService', () => ({
  __esModule: true,
  default: { getRealm: jest.fn(async () => ({})) },
}));
jest.mock('../../../services/offline/getNotes', () => ({
  resolveLocalOwnerId: jest.fn(async () => 'user-1'),
}));
jest.mock('../../../services/api/notesApi', () => ({
  __esModule: true,
  default: {
    updateNote: jest.fn(),
    getNoteCategories: jest.fn(async () => ({ data: [{ id: 'cat-1', name: '工作' }] })),
  },
}));
jest.mock('../../../services/api/tagApi', () => ({
  __esModule: true,
  default: { createTag: jest.fn() },
}));
jest.mock('../../../services/notes/tagCatalog', () => ({
  buildTagCatalog: jest.fn(() => [
    { id: 'tag-1', name: '工作', color: '#4CAF50', count: 1 },
  ]),
}));
const mockRecoveryStatus = jest.fn();
jest.mock('../../../services/security/noteRecoveryService', () => ({
  getRecoveryStatus: (...args) => mockRecoveryStatus(...args),
}));

const notesApi = require('../../../services/api/notesApi').default;
const NoteOrganizationModal = require('../NoteOrganizationModal').default;

const READY_RECOVERY = {
  localKeyPresent: true,
  localKeyId: '+N9dmIUHmsY=',
  remotePresent: true,
  remoteVersion: 1,
  remoteKeyId: '+N9dmIUHmsY=',
  keyMatchesRemote: true,
};

describe('NoteOrganizationModal', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockServerCategories = [];
    notesApi.updateNote.mockResolvedValue({ success: true });
    mockRecoveryStatus.mockResolvedValue({
      localKeyPresent: false,
      remotePresent: false,
      keyMatchesRemote: false,
    });
  });

  test('展示已有标签，保存时显式传 tags 与 category_id: null', async () => {
    const onSaved = jest.fn();
    const { getByTestId } = render(
      <NoteOrganizationModal
        visible
        noteId="note-1"
        initialTags={['工作']}
        initialCategoryId={null}
        onClose={jest.fn()}
        onSaved={onSaved}
      />,
    );

    await waitFor(() =>
      expect(getByTestId('action.tagSelector.remove.工作')).toBeTruthy(),
    );
    fireEvent.press(getByTestId('action.noteOrganization.save'));

    await waitFor(() =>
      expect(notesApi.updateNote).toHaveBeenCalledWith('note-1', {
        tags: ['工作'],
        category_id: null,
        is_public: false,
        is_encrypted: false,
        is_synced: false,
      }),
    );
    expect(onSaved).toHaveBeenCalledWith({
      tags: ['工作'],
      categoryId: null,
      isPublic: false,
      isEncrypted: false,
    });
  });

  test('未准备好密钥/恢复码时开启加密被拦截，不保存 is_encrypted', async () => {
    const alertSpy = jest.spyOn(mockRN.Alert, 'alert').mockImplementation(() => {});
    const { getByTestId } = render(
      <NoteOrganizationModal
        visible
        noteId="note-1"
        initialTags={[]}
        initialCategoryId={null}
        onClose={jest.fn()}
      />,
    );
    await waitFor(() => expect(getByTestId('switch.noteOrganization.isEncrypted')).toBeTruthy());
    fireEvent(getByTestId('switch.noteOrganization.isEncrypted'), 'valueChange', true);
    await waitFor(() =>
      expect(alertSpy).toHaveBeenCalledWith(
        '需要先准备好恢复码',
        expect.any(String),
      ),
    );
    expect(getByTestId('switch.noteOrganization.isEncrypted').props.value).toBe(false);
    alertSpy.mockRestore();
  });

  test('本机有密钥但未设置恢复码时仍阻止开启加密', async () => {
    mockRecoveryStatus.mockResolvedValue({
      localKeyPresent: true,
      remotePresent: false,
      keyMatchesRemote: false,
    });
    const alertSpy = jest.spyOn(mockRN.Alert, 'alert').mockImplementation(() => {});
    const { getByTestId } = render(
      <NoteOrganizationModal
        visible
        noteId="note-1"
        initialTags={[]}
        initialCategoryId={null}
        onClose={jest.fn()}
      />,
    );
    await waitFor(() => expect(getByTestId('switch.noteOrganization.isEncrypted')).toBeTruthy());
    fireEvent(getByTestId('switch.noteOrganization.isEncrypted'), 'valueChange', true);
    await waitFor(() =>
      expect(alertSpy).toHaveBeenCalledWith(
        '需要先准备好恢复码',
        expect.stringContaining('生成恢复码并确认保存'),
      ),
    );
    expect(getByTestId('switch.noteOrganization.isEncrypted').props.value).toBe(false);
    alertSpy.mockRestore();
  });

  test('已加密笔记不能在客户端关闭加密（避免明文回落）', async () => {
    const alertSpy = jest.spyOn(mockRN.Alert, 'alert').mockImplementation(() => {});
    const { getByTestId } = render(
      <NoteOrganizationModal
        visible
        noteId="note-1"
        initialTags={[]}
        initialCategoryId={null}
        initialIsEncrypted
        onClose={jest.fn()}
      />,
    );
    await waitFor(() => expect(getByTestId('switch.noteOrganization.isEncrypted')).toBeTruthy());
    expect(getByTestId('switch.noteOrganization.isEncrypted').props.value).toBe(true);

    fireEvent(getByTestId('switch.noteOrganization.isEncrypted'), 'valueChange', false);
    expect(alertSpy).toHaveBeenCalledWith(
      '暂不支持关闭加密',
      expect.any(String),
    );
    expect(getByTestId('switch.noteOrganization.isEncrypted').props.value).toBe(true);
    alertSpy.mockRestore();
  });

  test('持有本机密钥且恢复码一致时开启加密会关闭公开并保存 is_encrypted/is_public=false', async () => {
    mockRecoveryStatus.mockResolvedValue(READY_RECOVERY);
    const onSaved = jest.fn();
    const { getByTestId } = render(
      <NoteOrganizationModal
        visible
        noteId="note-1"
        initialTags={[]}
        initialCategoryId={null}
        initialIsPublic
        onClose={jest.fn()}
        onSaved={onSaved}
      />,
    );
    await waitFor(() => expect(getByTestId('switch.noteOrganization.isEncrypted')).toBeTruthy());
    fireEvent(getByTestId('switch.noteOrganization.isEncrypted'), 'valueChange', true);
    await waitFor(() =>
      expect(getByTestId('switch.noteOrganization.isEncrypted').props.value).toBe(true),
    );
    expect(getByTestId('switch.noteOrganization.isPublic').props.value).toBe(false);
    expect(getByTestId('switch.noteOrganization.isPublic').props.disabled).toBe(true);

    fireEvent.press(getByTestId('action.noteOrganization.save'));
    await waitFor(() =>
      expect(notesApi.updateNote).toHaveBeenCalledWith('note-1', {
        tags: [],
        category_id: null,
        is_public: false,
        is_encrypted: true,
        is_synced: false,
      }),
    );
    expect(onSaved).toHaveBeenCalledWith(
      expect.objectContaining({ isEncrypted: true, isPublic: false }),
    );
  });

  test('公开开关随笔记状态初始化，保存时上行 is_public', async () => {
    const onSaved = jest.fn();
    const { getByTestId } = render(
      <NoteOrganizationModal
        visible
        noteId="note-1"
        initialTags={[]}
        initialCategoryId={null}
        initialIsPublic
        onClose={jest.fn()}
        onSaved={onSaved}
      />,
    );

    await waitFor(() => expect(getByTestId('switch.noteOrganization.isPublic')).toBeTruthy());
    expect(getByTestId('switch.noteOrganization.isPublic').props.value).toBe(true);

    fireEvent(getByTestId('switch.noteOrganization.isPublic'), 'valueChange', false);
    fireEvent.press(getByTestId('action.noteOrganization.save'));

    await waitFor(() =>
      expect(notesApi.updateNote).toHaveBeenCalledWith(
        'note-1',
        expect.objectContaining({ is_public: false }),
      ),
    );
    expect(onSaved).toHaveBeenCalledWith(
      expect.objectContaining({ isPublic: false }),
    );
  });

  test('选择本地分类后保存 category_id', async () => {
    const { getByTestId } = render(
      <NoteOrganizationModal
        visible
        noteId="note-1"
        initialTags={[]}
        initialCategoryId={null}
        onClose={jest.fn()}
        onSaved={jest.fn()}
      />,
    );

    await waitFor(() => expect(getByTestId('action.noteOrganization.pickCategory')).toBeTruthy());
    fireEvent.press(getByTestId('action.noteOrganization.pickCategory'));
    await waitFor(() => expect(getByTestId('item.categoryPicker.cat-1')).toBeTruthy());
    fireEvent.press(getByTestId('item.categoryPicker.cat-1'));

    fireEvent.press(getByTestId('action.noteOrganization.save'));

    await waitFor(() =>
      expect(notesApi.updateNote).toHaveBeenCalledWith(
        'note-1',
        expect.objectContaining({ category_id: 'cat-1' }),
      ),
    );
  });

  test('NA-ORG-08：同名分类只保留服务端 UUID，不再重复展示本地旧分类', async () => {
    mockServerCategories = [{ id: 'server-cat-1', name: '工作' }];
    const { getByTestId, queryByTestId } = render(
      <NoteOrganizationModal
        visible
        noteId="note-1"
        initialTags={[]}
        initialCategoryId={null}
        onClose={jest.fn()}
        onSaved={jest.fn()}
      />,
    );

    await waitFor(() => expect(getByTestId('action.noteOrganization.pickCategory')).toBeTruthy());
    fireEvent.press(getByTestId('action.noteOrganization.pickCategory'));

    await waitFor(() => expect(getByTestId('item.categoryPicker.server-cat-1')).toBeTruthy());
    expect(queryByTestId('item.categoryPicker.cat-1')).toBeNull();

    fireEvent.press(getByTestId('item.categoryPicker.server-cat-1'));
    fireEvent.press(getByTestId('action.noteOrganization.save'));

    await waitFor(() =>
      expect(notesApi.updateNote).toHaveBeenCalledWith(
        'note-1',
        expect.objectContaining({ category_id: 'server-cat-1' }),
      ),
    );
  });

  test('NA-ORG-08：旧笔记的本地分类 id 在合并后仍显示为已有分类而不是「未分类」', async () => {
    mockServerCategories = [{ id: 'server-cat-1', name: '工作' }];
    const { getByTestId } = render(
      <NoteOrganizationModal
        visible
        noteId="note-1"
        initialTags={[]}
        initialCategoryId="cat-1"
        onClose={jest.fn()}
        onSaved={jest.fn()}
      />,
    );

    // clearCategory 只在 selectedCategory 非空时渲染；能出现说明按名称回退成功。
    await waitFor(() =>
      expect(getByTestId('action.noteOrganization.clearCategory')).toBeTruthy(),
    );
  });
});
