/**
 * 知识库设置页成员管理：加载、添加、改角色、移除与失败可见。
 *
 * 后端已提供 /knowledge-bases/{id}/members/ 全套端点；本测试锁定页面
 * 不再用 disabled 占位按钮，且按真实返回形状 {user, role} 渲染。
 */
const React = require('react');
const {render, fireEvent, waitFor} = require('@testing-library/react-native');

const mockColors = new Proxy(
  {},
  {get: (_target, key) => (typeof key === 'string' ? '#336699' : undefined)},
);

jest.mock('../../../context/ThemeContext', () => ({
  useTheme: () => ({
    theme: {colors: mockColors, isDarkMode: false},
    colors: mockColors,
    isDarkMode: false,
  }),
}));

const mockGoBack = jest.fn();
jest.mock('@react-navigation/native', () => ({
  useNavigation: () => ({goBack: mockGoBack}),
}));

jest.mock('../../../components/common', () => {
  const ReactMock = require('react');
  const {View, Text, TouchableOpacity} = require('react-native');
  return {
    Card: ({children, ...props}) => ReactMock.createElement(View, props, children),
    Button: ({title, onPress, testID, disabled}) =>
      ReactMock.createElement(
        TouchableOpacity,
        {onPress, testID, disabled},
        ReactMock.createElement(Text, null, title),
      ),
    EmptyState: ({message}) => ReactMock.createElement(Text, null, message),
  };
});

jest.mock('../../../redux/slices/knowledgeBaseSlice', () => ({
  deleteKnowledgeBase: jest.fn(() => ({type: 'knowledgeBase/delete'})),
  updateKnowledgeBase: jest.fn(() => ({type: 'knowledgeBase/update'})),
  fetchKnowledgeBaseMembers: jest.fn(id => ({
    type: 'knowledgeBase/fetchMembers',
    id,
  })),
  addKnowledgeBaseMember: jest.fn(arg => ({
    type: 'knowledgeBase/addMember',
    arg,
    unwrap: () => Promise.resolve(),
  })),
  updateKnowledgeBaseMemberRole: jest.fn(arg => ({
    type: 'knowledgeBase/updateMemberRole',
    arg,
    unwrap: () => Promise.resolve(),
  })),
  removeKnowledgeBaseMember: jest.fn(arg => ({
    type: 'knowledgeBase/removeMember',
    arg,
    unwrap: () => Promise.resolve(),
  })),
}));

const mockDispatch = jest.fn(action => action);

let mockState = {
  knowledgeBase: {
    currentKnowledgeBase: null,
    membersStatus: 'idle',
    membersError: null,
    memberActionStatus: 'idle',
  },
};

jest.mock('react-redux', () => ({
  useDispatch: () => mockDispatch,
  useSelector: selector => selector(mockState),
}));

const members = [
  {
    id: 'user-1',
    username: 'alice',
    email: 'alice@example.com',
    name: 'alice',
    role: 'editor',
  },
  {
    id: 'user-2',
    username: 'bob',
    email: 'bob@example.com',
    name: 'bob',
    role: 'viewer',
  },
];

const setMembersState = (overrides = {}) => {
  mockState = {
    knowledgeBase: {
      currentKnowledgeBase: {
        id: 'kb-1',
        name: '团队知识库',
        description: '共享知识',
        is_public: false,
        members,
        memberCount: members.length,
      },
      membersStatus: 'idle',
      membersError: null,
      memberActionStatus: 'idle',
      ...overrides,
    },
  };
};

const SettingsTab = require('../SettingsTab').default;
const {
  fetchKnowledgeBaseMembers,
  addKnowledgeBaseMember,
  updateKnowledgeBaseMemberRole,
  removeKnowledgeBaseMember,
} = require('../../../redux/slices/knowledgeBaseSlice');

const renderTab = () => render(React.createElement(SettingsTab, {kbId: 'kb-1'}));

describe('SettingsTab 知识库成员管理', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    setMembersState();
  });

  test('挂载时加载成员并按 {user, role} 形状展示', () => {
    const {getByText} = renderTab();

    expect(fetchKnowledgeBaseMembers).toHaveBeenCalledWith('kb-1');
    expect(getByText('alice')).toBeTruthy();
    expect(getByText('alice@example.com')).toBeTruthy();
    expect(getByText('编辑者')).toBeTruthy();
    expect(getByText('bob')).toBeTruthy();
    expect(getByText('查看者')).toBeTruthy();
  });

  test('添加成员：输入用户名、选择角色并提交', async () => {
    const {getByTestId, queryByTestId} = renderTab();

    fireEvent.press(getByTestId('action.knowledgeBaseSettings.addMember'));
    fireEvent.changeText(
      getByTestId('input.knowledgeBaseSettings.memberUsername'),
      'bob',
    );
    fireEvent.press(getByTestId('action.knowledgeBaseSettings.memberRole.editor'));
    fireEvent.press(getByTestId('action.knowledgeBaseSettings.confirmAddMember'));

    await waitFor(() => {
      expect(addKnowledgeBaseMember).toHaveBeenCalledWith({
        kbId: 'kb-1',
        memberData: {username: 'bob', role: 'editor'},
      });
    });
    await waitFor(() => {
      expect(queryByTestId('input.knowledgeBaseSettings.memberUsername')).toBeNull();
    });
  });

  test('添加失败在弹窗内显示服务端错误', async () => {
    addKnowledgeBaseMember.mockImplementationOnce(() => ({
      type: 'knowledgeBase/addMember',
      unwrap: () => Promise.reject({message: '指定的用户不存在'}),
    }));

    const {getByTestId, getByText} = renderTab();

    fireEvent.press(getByTestId('action.knowledgeBaseSettings.addMember'));
    fireEvent.changeText(
      getByTestId('input.knowledgeBaseSettings.memberUsername'),
      'nobody',
    );
    fireEvent.press(getByTestId('action.knowledgeBaseSettings.confirmAddMember'));

    await waitFor(() => {
      expect(getByText('指定的用户不存在')).toBeTruthy();
    });
  });

  test('成员操作弹窗可更新角色', async () => {
    const {getByTestId} = renderTab();

    fireEvent.press(getByTestId('action.knowledgeBaseSettings.memberActions.user-1'));
    fireEvent.press(getByTestId('action.knowledgeBaseSettings.setMemberRole.admin'));

    await waitFor(() => {
      expect(updateKnowledgeBaseMemberRole).toHaveBeenCalledWith({
        kbId: 'kb-1',
        userId: 'user-1',
        role: 'admin',
      });
    });
  });

  test('移除成员需要二次确认', async () => {
    const {getByTestId} = renderTab();

    fireEvent.press(getByTestId('action.knowledgeBaseSettings.memberActions.user-2'));
    fireEvent.press(getByTestId('action.knowledgeBaseSettings.removeMember'));
    fireEvent.press(getByTestId('action.knowledgeBaseSettings.confirmRemoveMember'));

    await waitFor(() => {
      expect(removeKnowledgeBaseMember).toHaveBeenCalledWith({
        kbId: 'kb-1',
        userId: 'user-2',
      });
    });
  });

  test('成员加载中显示 loading，失败显示错误并可重试', () => {
    setMembersState({membersStatus: 'loading', currentKnowledgeBase: null});
    const loading = renderTab();
    expect(loading.getByTestId('state.knowledgeBaseSettings.membersLoading')).toBeTruthy();
    loading.unmount();

    setMembersState({
      membersStatus: 'failed',
      membersError: {message: '获取知识库成员失败'},
      currentKnowledgeBase: null,
    });
    const failed = renderTab();
    expect(failed.getByText('获取知识库成员失败')).toBeTruthy();

    fireEvent.press(failed.getByTestId('action.knowledgeBaseSettings.retryMembers'));
    expect(fetchKnowledgeBaseMembers).toHaveBeenCalledTimes(1);
  });

  test('viewer 角色隐藏添加与成员操作入口，并显示只读提示', () => {
    setMembersState({
      currentKnowledgeBase: {
        id: 'kb-1',
        name: '团队知识库',
        description: '共享知识',
        is_public: false,
        members,
        memberCount: members.length,
        myRole: 'viewer',
      },
    });
    const {queryByTestId, getByTestId} = renderTab();

    expect(queryByTestId('action.knowledgeBaseSettings.addMember')).toBeNull();
    expect(
      queryByTestId('action.knowledgeBaseSettings.memberActions.user-1'),
    ).toBeNull();
    expect(
      queryByTestId('action.knowledgeBaseSettings.memberActions.user-2'),
    ).toBeNull();
    expect(
      getByTestId('state.knowledgeBaseSettings.membersReadOnly'),
    ).toBeTruthy();
  });

  test('admin 角色保留添加与成员操作入口', () => {
    setMembersState({
      currentKnowledgeBase: {
        id: 'kb-1',
        name: '团队知识库',
        description: '共享知识',
        is_public: false,
        members,
        memberCount: members.length,
        myRole: 'admin',
      },
    });
    const {queryByTestId, getByTestId} = renderTab();

    expect(getByTestId('action.knowledgeBaseSettings.addMember')).toBeTruthy();
    expect(
      getByTestId('action.knowledgeBaseSettings.memberActions.user-1'),
    ).toBeTruthy();
    expect(
      queryByTestId('state.knowledgeBaseSettings.membersReadOnly'),
    ).toBeNull();
  });
});
