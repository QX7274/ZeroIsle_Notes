/**
 * NA-CARD-12：卡片笔记的标签/分类与置顶入口。
 *
 * 卡片编辑器此前只能改样式/图片，没有任何元数据入口。这里挂载真实
 * CardNoteScreen（原生模块全部替身），锁定：
 * 1. 已保存的卡片可以置顶，走 notesApi.updateNote、按钮状态跟随；
 * 2. 「标签」打开与文本编辑器共用的 NoteOrganizationModal，并带上当前标签/分类；
 * 3. 尚未保存的卡片点击时给可见提示，不写一条孤立记录。
 */
const React = require('react');
const {render, fireEvent, waitFor} = require('@testing-library/react-native');
const {Alert} = require('react-native');

const fakeState = {
  auth: {user: null},
  notes: {entities: {}},
  settings: {autoSave: true},
};

jest.mock('react-redux', () => ({
  useDispatch: () => jest.fn(),
  useSelector: selector => selector(fakeState),
}));

jest.mock('../../../context/ThemeContext', () => ({
  useTheme: () => ({
    colors: {
      background: '#FFFFFF',
      surface: '#FFFFFF',
      card: '#F5F5F5',
      text: '#111111',
      textSecondary: '#666666',
      onSurface: '#111111',
      onSurfaceVariant: '#666666',
      border: '#DDDDDD',
      primary: '#2563EB',
      onPrimary: '#FFFFFF',
      secondary: '#7C3AED',
      error: '#DC2626',
      onError: '#FFFFFF',
    },
    dimensions: {},
  }),
}));

const mockNoteRecord = {
  _id: 'n1',
  title: '卡片标题',
  content: '卡片正文',
  word_count: 4,
  is_pinned: false,
  tags: ['工作', '灵感'],
  category_id: 'cat-1',
  is_public: true,
  cardStyle: 'default',
  cardData: null,
  audioFiles: JSON.stringify([
    {
      id: 'a1',
      name: '录音一',
      path: '/docs/a1.m4a',
      duration: 1000,
      timestamp: '2026-12-11 10:00',
    },
    {
      id: 'a2',
      name: '录音二',
      path: '/docs/a2.m4a',
      duration: 2000,
      timestamp: '2026-12-11 10:05',
    },
  ]),
};

jest.mock('../../../services/database/realmService', () => ({
  __esModule: true,
  default: {
    getRealm: jest.fn(async () => ({
      objectForPrimaryKey: jest.fn(() => mockNoteRecord),
    })),
  },
}));

jest.mock('../../../services/api/notesApi', () => ({
  __esModule: true,
  default: {
    updateNote: jest.fn(async () => ({success: true})),
    createNote: jest.fn(async note => ({data: note})),
  },
}));

jest.mock('../../../services/notes/noteUploadPreparation', () => ({
  ensureNoteUploaded: jest.fn(),
}));

jest.mock('../../../services/audio/nativeAudioService', () => ({
  __esModule: true,
  default: {
    addListener: jest.fn(),
    removeListener: jest.fn(),
    startRecording: jest.fn(async () => '/tmp/a.m4a'),
    stopRecording: jest.fn(async () => ({path: '/tmp/a.m4a', duration: 1000})),
    startSpeechToText: jest.fn(),
    stopSpeechToText: jest.fn(),
    playAudio: jest.fn(),
    destroy: jest.fn(),
  },
}));

jest.mock('react-native-image-picker', () => ({showImagePicker: jest.fn()}));
jest.mock('react-native-fs', () => ({
  DocumentDirectoryPath: '/docs',
  DownloadDirectoryPath: '/downloads',
  copyFile: jest.fn(async () => true),
  unlink: jest.fn(async () => true),
  exists: jest.fn(async () => true),
  mkdir: jest.fn(async () => true),
  readDir: jest.fn(async () => []),
  writeFile: jest.fn(async () => true),
}));

jest.mock('../../../components/common/Card', () => ({
  XiaohongshuCard: () => null,
  DouyinCard: () => null,
  ZhihuCard: () => null,
}));

jest.mock('../../../components/viewer/ViewerLayout', () => {
  const R = require('react');
  const {View} = require('react-native');
  return ({children, headerLeft, headerRight}) =>
    R.createElement(
      View,
      null,
      R.createElement(View, null, headerLeft),
      R.createElement(View, null, headerRight),
      children,
    );
});

jest.mock('../../../components/viewer/BackButton', () => () => null);
jest.mock('../../../components/common/SaveButton', () => () => null);

jest.mock('../../../components/note/NoteOrganizationModal', () => {
  const R = require('react');
  const {View} = require('react-native');
  return props =>
    props.visible
      ? R.createElement(View, {
          testID: 'mock.cardNote.organization',
          accessibilityLabel: JSON.stringify({
            noteId: props.noteId,
            initialTags: props.initialTags,
            initialCategoryId: props.initialCategoryId,
            initialIsPublic: props.initialIsPublic,
          }),
        })
      : null;
});

jest.mock('../../../components/common/ToastHelper', () => ({
  showToast: {
    success: jest.fn(),
    error: jest.fn(),
    info: jest.fn(),
    warning: jest.fn(),
  },
}));

jest.mock('../../../services/networkErrorService', () => ({
  __esModule: true,
  default: {handleApiError: jest.fn()},
}));

jest.mock('../../../services/offline/getNotes', () => ({
  resolveLocalOwnerId: jest.fn(async () => 'user-1'),
  markNoteOpenedFromParams: jest.fn(),
}));

const notesApi = require('../../../services/api/notesApi').default;
const {ensureNoteUploaded} = require('../../../services/notes/noteUploadPreparation');
const nativeAudioService = require('../../../services/audio/nativeAudioService').default;
const {showToast} = require('../../../components/common/ToastHelper');
const CardNoteScreen = require('../CardNoteScreen').default;

const createNavigation = () => ({
  setParams: jest.fn(),
  goBack: jest.fn(),
  navigate: jest.fn(),
  addListener: jest.fn(() => jest.fn()),
});

const renderExistingCard = () =>
  render(
    React.createElement(CardNoteScreen, {
      route: {params: {noteId: 'n1'}},
      navigation: createNavigation(),
    }),
  );

const renderExistingCardWithNavigation = () => {
  const navigation = createNavigation();
  return {
    navigation,
    utils: render(
      React.createElement(CardNoteScreen, {
        route: {params: {noteId: 'n1'}},
        navigation,
      }),
    ),
  };
};

describe('CardNoteScreen 标签/分类与置顶（NA-CARD-12）', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    jest.spyOn(Alert, 'alert').mockImplementation(() => {});
    notesApi.updateNote.mockResolvedValue({success: true});
    ensureNoteUploaded.mockResolvedValue({ok: true, serverId: 'server-1'});
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  test('已保存卡片可置顶，更新按钮状态并提示', async () => {
    const utils = renderExistingCard();

    const pin = await utils.findByTestId('action.cardNote.tool.pin');
    fireEvent.press(pin);

    await waitFor(() =>
      expect(notesApi.updateNote).toHaveBeenCalledWith('n1', {is_pinned: true}),
    );
    expect(showToast.success).toHaveBeenCalledWith('已置顶');
    const updated = utils.getByTestId('action.cardNote.tool.pin');
    expect(updated.props.accessibilityState).toEqual({selected: true});
  });

  test('标签入口带入当前标签/分类并打开共用面板', async () => {
    const utils = renderExistingCard();

    fireEvent.press(await utils.findByTestId('action.cardNote.tool.organize'));

    const modal = await utils.findByTestId('mock.cardNote.organization');
    expect(JSON.parse(modal.props.accessibilityLabel)).toEqual({
      noteId: 'n1',
      initialTags: ['工作', '灵感'],
      initialCategoryId: 'cat-1',
      initialIsPublic: true,
    });
  });

  test('录音列表可逐条播放并删除，删除后同步到笔记', async () => {
    const utils = renderExistingCard();

    fireEvent.press(await utils.findByTestId('action.cardNote.audio.manage'));
    expect(utils.getByTestId('modal.cardNote.audioList')).toBeTruthy();

    fireEvent.press(utils.getByTestId('action.cardNote.audio.play.a1'));
    expect(nativeAudioService.playAudio).toHaveBeenCalledWith('/docs/a1.m4a');

    fireEvent.press(utils.getByTestId('action.cardNote.audio.delete.a2'));
    const deleteCall = Alert.alert.mock.calls.find(
      call => call[0] === '删除录音',
    );
    expect(deleteCall).toBeTruthy();
    await deleteCall[2].find(button => button.style === 'destructive').onPress();

    await waitFor(() =>
      expect(notesApi.updateNote).toHaveBeenCalledWith(
        'n1',
        expect.objectContaining({audioFiles: expect.any(String)}),
      ),
    );
    const payload = notesApi.updateNote.mock.calls.find(
      call => call[1] && call[1].audioFiles,
    )[1];
    const remaining = JSON.parse(payload.audioFiles);
    expect(remaining.map(item => item.id)).toEqual(['a1']);
  });

  test('未保存卡片点击元数据入口只提示先保存', async () => {
    const utils = render(
      React.createElement(CardNoteScreen, {
        route: {params: {}},
        navigation: createNavigation(),
      }),
    );

    fireEvent.press(await utils.findByTestId('action.cardNote.tool.organize'));

    expect(Alert.alert).toHaveBeenCalledWith(
      '请先保存',
      '笔记保存后才能添加标签与分类',
    );
    expect(utils.queryByTestId('mock.cardNote.organization')).toBeNull();
    expect(notesApi.updateNote).not.toHaveBeenCalled();
  });

  test('提醒入口先确保笔记上行，再带服务端 id 进入创建页', async () => {
    const {utils, navigation} = renderExistingCardWithNavigation();

    fireEvent.press(await utils.findByTestId('action.cardNote.tool.reminder'));

    await waitFor(() =>
      expect(ensureNoteUploaded).toHaveBeenCalledWith('n1'),
    );
    expect(navigation.navigate).toHaveBeenCalledWith('AddReminder', {
      noteId: 'server-1',
      noteTitle: '卡片标题',
    });
  });

  test('离线时提醒入口明确提示，不进入创建页', async () => {
    ensureNoteUploaded.mockResolvedValue({ok: false, reason: 'offline'});
    const {utils, navigation} = renderExistingCardWithNavigation();

    fireEvent.press(await utils.findByTestId('action.cardNote.tool.reminder'));

    await waitFor(() =>
      expect(Alert.alert).toHaveBeenCalledWith(
        '无法创建提醒',
        '当前离线，请联网并同步笔记后再创建提醒',
      ),
    );
    expect(navigation.navigate).not.toHaveBeenCalledWith(
      'AddReminder',
      expect.anything(),
    );
  });
});
