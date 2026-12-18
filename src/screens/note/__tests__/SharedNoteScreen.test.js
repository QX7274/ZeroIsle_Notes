/**
 * 公开分享只读页（NA-SHARE-05/06）。
 *
 * 页面只消费服务端校验通过后返回的 `note_detail`：
 * - 无密码分享直接展示正文；
 * - 密码分享先停在密码态，密码错误留在原页；
 * - 失效/删除/加密由后端返回错误文案，页面提供重试；
 * - 不支持内联预览的类型给出提示，不渲染空白正文。
 */
const React = require('react');
const {
  render,
  fireEvent,
  configure,
} = require('@testing-library/react-native');

// 首屏要等 mock 的分享请求返回；默认 1s 查找窗口在并发测试负载下会假失败。
configure({ asyncUtilTimeout: 15000 });
jest.setTimeout(60000);

jest.mock('../../../context/ThemeContext', () => ({
  useTheme: () => ({
    theme: {
      colors: {
        background: '#FFFFFF',
        card: '#F5F5F5',
        surface: '#FFFFFF',
        text: '#111111',
        textLight: '#999999',
        primary: '#2563EB',
        danger: '#D32F2F',
        border: '#DDDDDD',
        white: '#FFFFFF',
      },
    },
    isDarkMode: false,
  }),
}));

jest.mock('../../../services/api/noteShareApi', () => ({
  getShareByCode: jest.fn(),
  verifySharePassword: jest.fn(),
}));

const noteShareApi = require('../../../services/api/noteShareApi');
const SharedNoteScreen = require('../SharedNoteScreen').default;

const CONTENT_PAYLOAD = {
  id: 'share-1',
  share_code: 'AbC123',
  note_title: '分享标题',
  note_detail: {
    id: 'note-1',
    title: '分享标题',
    content: '这是公开分享的正文。',
    note_type: 'markdown',
    updated_at: '2026-12-01T10:00:00Z',
  },
};

const mount = (params = { code: 'AbC123' }) => {
  const navigation = { goBack: jest.fn() };
  const utils = render(
    React.createElement(SharedNoteScreen, { route: { params }, navigation }),
  );
  return { ...utils, navigation };
};

describe('SharedNoteScreen', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  test('无密码分享直接展示服务端返回的正文', async () => {
    noteShareApi.getShareByCode.mockResolvedValue(CONTENT_PAYLOAD);
    const { findByTestId } = mount();

    await findByTestId('state.sharedNote.content');

    expect(noteShareApi.getShareByCode).toHaveBeenCalledWith('AbC123');
    expect((await findByTestId('text.sharedNote.content')).props.children).toBe(
      '这是公开分享的正文。',
    );
    expect((await findByTestId('text.sharedNote.title')).props.children).toBe(
      '分享标题',
    );
  });

  test('密码分享先停在密码态，校验通过后展示正文', async () => {
    noteShareApi.getShareByCode.mockResolvedValue({
      requires_password: true,
      share: { id: 'share-1', share_code: 'AbC123' },
    });
    noteShareApi.verifySharePassword.mockResolvedValue(CONTENT_PAYLOAD);
    const { findByTestId, getByTestId } = mount();

    await findByTestId('state.sharedNote.password');
    fireEvent.changeText(getByTestId('input.sharedNote.password'), '  secret  ');
    fireEvent.press(getByTestId('action.sharedNote.verify'));

    await findByTestId('state.sharedNote.content');
    expect(noteShareApi.verifySharePassword).toHaveBeenCalledWith(
      'share-1',
      'secret',
    );
    expect(getByTestId('text.sharedNote.content').props.children).toBe(
      '这是公开分享的正文。',
    );
  });

  test('密码错误留在密码态并显示错误文案', async () => {
    noteShareApi.getShareByCode.mockResolvedValue({
      requires_password: true,
      share: { id: 'share-1' },
    });
    noteShareApi.verifySharePassword.mockRejectedValue({
      response: { data: { error: '密码错误' } },
    });
    const { findByTestId, getByTestId } = mount();

    await findByTestId('state.sharedNote.password');
    fireEvent.changeText(getByTestId('input.sharedNote.password'), 'wrong');
    fireEvent.press(getByTestId('action.sharedNote.verify'));

    expect((await findByTestId('text.sharedNote.passwordError')).props.children).toBe(
      '密码错误',
    );
    expect(getByTestId('state.sharedNote.password')).toBeTruthy();
  });

  test('空密码不发请求，提示输入', async () => {
    noteShareApi.getShareByCode.mockResolvedValue({
      requires_password: true,
      share: { id: 'share-1' },
    });
    const { findByTestId, getByTestId } = mount();

    await findByTestId('state.sharedNote.password');
    fireEvent.press(getByTestId('action.sharedNote.verify'));

    expect((await findByTestId('text.sharedNote.passwordError')).props.children).toBe(
      '请输入访问密码',
    );
    expect(noteShareApi.verifySharePassword).not.toHaveBeenCalled();
  });

  test('分享失效显示错误并可重试成功', async () => {
    noteShareApi.getShareByCode.mockRejectedValueOnce({
      response: { data: { error: '分享不存在或已失效' } },
    });
    const { findByTestId, getByTestId } = mount();

    expect((await findByTestId('text.sharedNote.error')).props.children).toBe(
      '分享不存在或已失效',
    );

    noteShareApi.getShareByCode.mockResolvedValue(CONTENT_PAYLOAD);
    fireEvent.press(getByTestId('action.sharedNote.retry'));

    await findByTestId('state.sharedNote.content');
    expect(noteShareApi.getShareByCode).toHaveBeenCalledTimes(2);
  });

  test('不支持预览的类型给出明确提示', async () => {
    noteShareApi.getShareByCode.mockResolvedValue({
      ...CONTENT_PAYLOAD,
      note_detail: {
        ...CONTENT_PAYLOAD.note_detail,
        note_type: 'pdf',
        content: '',
      },
    });
    const { findByTestId } = mount();

    expect(await findByTestId('text.sharedNote.unsupported')).toBeTruthy();
  });

  test('缺少分享码时不发请求', async () => {
    const { findByTestId } = mount({});

    expect((await findByTestId('text.sharedNote.error')).props.children).toBe(
      '缺少分享码',
    );
    expect(noteShareApi.getShareByCode).not.toHaveBeenCalled();
  });

  test('返回按钮调用 navigation.goBack', async () => {
    noteShareApi.getShareByCode.mockResolvedValue(CONTENT_PAYLOAD);
    const { findByTestId, getByTestId, navigation } = mount();

    await findByTestId('state.sharedNote.content');
    fireEvent.press(getByTestId('action.sharedNote.back'));

    expect(navigation.goBack).toHaveBeenCalledTimes(1);
  });
});
