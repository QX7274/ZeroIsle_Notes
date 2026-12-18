/**
 * 笔记评论区（NA-EXT-01）：
 * - loading/empty/error/success 四态可见；
 * - 加载失败展示后端 403 文案并可重试，不退化成空列表；
 * - 发表评论走 createComment，回复走 replyComment，成功后清空输入并静默刷新；
 * - 提交失败内联提示；点赞/取消点赞按本地状态切换并同步服务端计数。
 */
const React = require('react');
const {
  render,
  fireEvent,
  waitFor,
  configure,
} = require('@testing-library/react-native');

// src/tests/jestSetup.js 把 FlatList 降级成不渲染任何子节点的宿主组件；
// 本用例需要看到 renderItem / ListEmptyComponent，按真实行为补一个最小实现。
const RN = require('react-native');
RN.FlatList = ({data = [], renderItem, keyExtractor, ListHeaderComponent, ListEmptyComponent, ListFooterComponent}) => {
  const rendered =
    data.length === 0 && ListEmptyComponent ? (
      <>{ListEmptyComponent}</>
    ) : (
      <>
        {data.map((item, index) => (
          <React.Fragment key={keyExtractor ? keyExtractor(item, index) : index}>
            {renderItem({item, index})}
          </React.Fragment>
        ))}
      </>
    );
  return (
    <RN.View>
      {ListHeaderComponent ? <>{ListHeaderComponent}</> : null}
      {rendered}
      {ListFooterComponent ? <>{ListFooterComponent}</> : null}
    </RN.View>
  );
};

configure({asyncUtilTimeout: 15000});
jest.setTimeout(60000);

jest.mock('../../../context/ThemeContext', () => ({
  useTheme: () => ({
    theme: {
      colors: {
        background: '#FFFFFF',
        card: '#F5F5F5',
        surface: '#FFFFFF',
        text: '#111111',
        textSecondary: '#666666',
        textDisabled: '#9CA3AF',
        primary: '#2563EB',
        error: '#D32F2F',
        border: '#DDDDDD',
        white: '#FFFFFF',
      },
    },
    isDarkMode: false,
  }),
}));

jest.mock('../../../services/api/noteCommentApi', () => ({
  getComments: jest.fn(),
  createComment: jest.fn(),
  replyComment: jest.fn(),
  updateComment: jest.fn(),
  deleteComment: jest.fn(),
  likeComment: jest.fn(),
  unlikeComment: jest.fn(),
}));

const noteCommentApi = require('../../../services/api/noteCommentApi');
const NoteCommentsScreen = require('../NoteCommentsScreen').default;

const NOTE_ID = '33333333-3333-5333-8333-333333333333';

const comment = (overrides = {}) => ({
  id: 'c1',
  noteId: NOTE_ID,
  userId: 'u1',
  username: 'alice',
  avatar: null,
  content: '第一条评论',
  parentId: null,
  createdAt: '2026-12-10T10:00:00Z',
  likesCount: 0,
  repliesCount: 0,
  isReply: false,
  ...overrides,
});

const pageOf = (items, extra = {}) => ({
  items,
  total: items.length,
  page: 1,
  pageSize: 20,
  totalPages: 1,
  ...extra,
});

const mount = (params = {}) => {
  const navigation = {goBack: jest.fn()};
  const route = {params: {noteId: NOTE_ID, title: '测试笔记', ...params}};
  const utils = render(
    React.createElement(NoteCommentsScreen, {route, navigation}),
  );
  return {...utils, navigation};
};

describe('NoteCommentsScreen', () => {
  beforeEach(() => {
    jest.resetAllMocks();
    noteCommentApi.getComments.mockResolvedValue(pageOf([comment()]));
  });

  test('加载成功后展示评论列表与总数', async () => {
    const {findByTestId, getByTestId} = mount();

    expect(getByTestId('state.noteComments.state.loading')).toBeTruthy();

    expect(await findByTestId('item.noteComments.c1')).toBeTruthy();
    expect(getByTestId('text.noteComments.content.c1').props.children).toBe(
      '第一条评论',
    );
    expect(getByTestId('text.noteComments.count').props.children).toBe('1 条');
    expect(noteCommentApi.getComments).toHaveBeenCalledWith(NOTE_ID, {
      page: 1,
      pageSize: 20,
    });
  });

  test('无评论时展示空态', async () => {
    noteCommentApi.getComments.mockResolvedValue(pageOf([]));

    const {findByTestId} = mount();

    expect(await findByTestId('state.noteComments.state.empty')).toBeTruthy();
  });

  test('加载失败展示后端文案，重试成功后进入列表', async () => {
    noteCommentApi.getComments
      .mockRejectedValueOnce(
        Object.assign(new Error('您没有权限查看此笔记的评论'), {
          code: 403,
          response: {
            status: 403,
            data: {detail: '您没有权限查看此笔记的评论'},
          },
        }),
      )
      .mockResolvedValueOnce(pageOf([comment()]));

    const {findByTestId, queryByTestId} = mount();

    expect(await findByTestId('state.noteComments.state.error')).toBeTruthy();
    expect(
      (await findByTestId('state.noteComments.error.message')).props.children,
    ).toBe('没有权限执行此操作');
    expect(queryByTestId('state.noteComments.state.empty')).toBeNull();

    const retryButton = await findByTestId('action.noteComments.retry');
    fireEvent.press(retryButton);

    expect(await findByTestId('item.noteComments.c1')).toBeTruthy();
    expect(noteCommentApi.getComments).toHaveBeenCalledTimes(2);
  });

  test('发表评论调用 createComment，成功后清空输入并刷新', async () => {
    noteCommentApi.getComments
      .mockResolvedValueOnce(pageOf([]))
      .mockResolvedValueOnce(pageOf([comment({content: '新评论'})]));
    noteCommentApi.createComment.mockResolvedValue(comment({content: '新评论'}));

    const {findByTestId, getByTestId} = mount();

    await findByTestId('state.noteComments.state.empty');
    fireEvent.changeText(getByTestId('input.noteComments.content'), '  新评论  ');
    fireEvent.press(getByTestId('action.noteComments.submit'));

    await waitFor(() => {
      expect(noteCommentApi.createComment).toHaveBeenCalledWith({
        note: NOTE_ID,
        content: '新评论',
      });
    });
    expect(await findByTestId('item.noteComments.c1')).toBeTruthy();
    expect(getByTestId('input.noteComments.content').props.value).toBe('');
    expect(noteCommentApi.getComments).toHaveBeenCalledTimes(2);
  });

  test('空内容提交给出内联提示且不发请求', async () => {
    noteCommentApi.getComments.mockResolvedValue(pageOf([]));

    const {findByTestId, getByTestId} = mount();

    await findByTestId('state.noteComments.state.empty');
    fireEvent.press(getByTestId('action.noteComments.submit'));

    expect(await findByTestId('state.noteComments.formError')).toBeTruthy();
    expect(noteCommentApi.createComment).not.toHaveBeenCalled();
  });

  test('提交失败展示内联错误，输入保留可重试', async () => {
    noteCommentApi.getComments.mockResolvedValue(pageOf([]));
    noteCommentApi.createComment.mockRejectedValue(
      Object.assign(new Error('评论内容不能为空或超过2000个字符'), {
        code: 400,
        response: {status: 400, data: {detail: '评论内容不能为空或超过2000个字符'}},
      }),
    );

    const {findByTestId, getByTestId} = mount();

    await findByTestId('state.noteComments.state.empty');
    fireEvent.changeText(getByTestId('input.noteComments.content'), '正文');
    fireEvent.press(getByTestId('action.noteComments.submit'));

    expect(await findByTestId('state.noteComments.formError')).toBeTruthy();
    expect(getByTestId('input.noteComments.content').props.value).toBe('正文');
  });

  test('刷新失败保留已有列表并显示可重试横幅', async () => {
    noteCommentApi.getComments
      .mockResolvedValueOnce(pageOf([comment()]))
      .mockRejectedValueOnce(
        Object.assign(new Error('服务器暂时不可用'), {
          code: 500,
          response: {status: 500, data: {detail: '服务器暂时不可用'}},
        }),
      );
    noteCommentApi.createComment.mockResolvedValue(comment({content: '新评论'}));

    const {findByTestId, getByTestId} = mount();

    await findByTestId('item.noteComments.c1');
    fireEvent.changeText(getByTestId('input.noteComments.content'), '新评论');
    fireEvent.press(getByTestId('action.noteComments.submit'));

    await waitFor(() => {
      expect(noteCommentApi.getComments).toHaveBeenCalledTimes(2);
    });
    expect(await findByTestId('state.noteComments.refreshError')).toBeTruthy();
    expect(getByTestId('item.noteComments.c1')).toBeTruthy();
    expect(getByTestId('action.noteComments.refreshRetry')).toBeTruthy();
  });

  test('回复评论展示回复目标并调用 replyComment', async () => {
    noteCommentApi.getComments.mockResolvedValue(pageOf([comment()]));
    noteCommentApi.replyComment.mockResolvedValue(comment({id: 'r1'}));

    const {findByTestId, getByTestId} = mount();

    await findByTestId('item.noteComments.c1');
    fireEvent.press(getByTestId('action.noteComments.reply.c1'));

    expect(await findByTestId('state.noteComments.replyTarget')).toBeTruthy();

    fireEvent.changeText(getByTestId('input.noteComments.content'), '回复内容');
    fireEvent.press(getByTestId('action.noteComments.submit'));

    await waitFor(() => {
      expect(noteCommentApi.replyComment).toHaveBeenCalledWith('c1', '回复内容');
    });
    expect(noteCommentApi.createComment).not.toHaveBeenCalled();
    expect(noteCommentApi.getComments).toHaveBeenCalledTimes(2);
  });

  test('点赞与取消点赞切换本地状态并同步计数', async () => {
    noteCommentApi.getComments.mockResolvedValue(pageOf([comment({likesCount: 0})]));
    noteCommentApi.likeComment.mockResolvedValue({status: 'success', likesCount: 1});
    noteCommentApi.unlikeComment.mockResolvedValue({status: 'success', likesCount: 0});

    const {findByTestId, getByTestId} = mount();

    await findByTestId('item.noteComments.c1');
    fireEvent.press(getByTestId('action.noteComments.like.c1'));

    await waitFor(() => {
      expect(noteCommentApi.likeComment).toHaveBeenCalledWith('c1');
    });
    await waitFor(() => {
      expect(
        getByTestId('action.noteComments.like.c1').props.accessibilityState
          .selected,
      ).toBe(true);
    });

    fireEvent.press(getByTestId('action.noteComments.like.c1'));

    await waitFor(() => {
      expect(noteCommentApi.unlikeComment).toHaveBeenCalledWith('c1');
    });
  });

  test('点赞失败展示 actionError，不吞掉错误', async () => {
    noteCommentApi.getComments.mockResolvedValue(pageOf([comment()]));
    noteCommentApi.likeComment.mockRejectedValue(
      Object.assign(new Error('您没有权限与此评论互动'), {
        code: 403,
        response: {status: 403, data: {detail: '您没有权限与此评论互动'}},
      }),
    );

    const {findByTestId, getByTestId} = mount();

    await findByTestId('item.noteComments.c1');
    fireEvent.press(getByTestId('action.noteComments.like.c1'));

    expect(await findByTestId('state.noteComments.actionError')).toBeTruthy();
  });
});
