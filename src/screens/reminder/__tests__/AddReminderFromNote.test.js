/**
 * NA-EDIT-08：从笔记创建提醒。
 *
 * 后端按服务端 Note UUID 建立 Reminder.note 关联，因此：
 * 1. 带 noteId 进入时展示关联笔记横幅并预填标题；
 * 2. 联网时走 createReminderFromNote（不再走通用创建接口）；
 * 3. 离线时提示需要联网，不伪装成普通本地提醒。
 */
const React = require('react');
const {render, fireEvent, waitFor} = require('@testing-library/react-native');

const mockRN = require('react-native');
mockRN.KeyboardAvoidingView = 'KeyboardAvoidingView';
mockRN.Keyboard = {dismiss: jest.fn()};
mockRN.ToastAndroid = {show: jest.fn()};

const mockInsets = {top: 24, bottom: 34, left: 0, right: 0};

jest.mock('react-native-safe-area-context', () => {
  const ReactMock = require('react');
  const RNMock = require('react-native');
  const SafeAreaView = props =>
    ReactMock.createElement(
      RNMock.View,
      {...props, testID: props.testID || 'mock.safeAreaView'},
      props.children,
    );
  return {
    SafeAreaView,
    SafeAreaProvider: ({children}) => children,
    useSafeAreaInsets: () => mockInsets,
  };
});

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

jest.mock('react-redux', () => ({
  useDispatch: () => jest.fn(action => action),
  useSelector: selector => selector({}),
}));

const mockCreateReminderFromNote = jest.fn(async () => ({
  success: true,
  data: {id: 'reminder-from-note-1', title: '项目评审', due_date: '2026-12-10T02:00:00.000Z'},
}));

jest.mock('../../../services/api/reminderApi', () => ({
  __esModule: true,
  default: {
    createReminder: jest.fn(async () => ({data: {id: 'r-general'}})),
    createReminderFromNote: (...args) => mockCreateReminderFromNote(...args),
  },
}));

const mockIsNetworkConnected = jest.fn(async () => true);
jest.mock('../../../services/network/networkService', () => ({
  isNetworkConnected: (...args) => mockIsNetworkConnected(...args),
}));

const mockSaveOfflineReminder = jest.fn(async reminder => ({...reminder, id: 'offline-1'}));
jest.mock('../../../services/reminder/reminderNotificationService', () => ({
  __esModule: true,
  default: {
    requestPermissions: jest.fn(async () => true),
    buildOfflineReminderPayload: jest.fn(reminder => ({...reminder, id: 'offline-1'})),
    saveOfflineReminder: (...args) => mockSaveOfflineReminder(...args),
    scheduleReminderNotification: jest.fn(async () => 'notification-1'),
  },
}));

jest.mock('../../../redux/slices/reminderSlice', () => ({
  addLocalReminder: jest.fn(payload => ({type: 'reminder/addLocalReminder', payload})),
  refreshUnsyncedCount: jest.fn(() => ({type: 'reminder/refreshUnsyncedCount'})),
}));

jest.mock('../../../config', () => ({
  DEV_MODE_CONFIG: {FEATURES: {SKIP_LOGIN_SCREEN: false}},
}));

jest.mock('../../../components/common/SafeDateTimePicker', () => () => null);

jest.mock('../../../components/common/ScreenHeaderBackButton', () => {
  const ReactMock = require('react');
  const RNMock = require('react-native');
  return props => ReactMock.createElement(RNMock.View, props);
});

const AddReminderScreen = require('../AddReminderScreen').default;
const reminderNotificationService =
  require('../../../services/reminder/reminderNotificationService').default;

const createNavigation = () => ({
  goBack: jest.fn(),
  navigate: jest.fn(),
  setOptions: jest.fn(),
  getState: jest.fn(() => ({routeNames: ['ReminderList']})),
});

const renderFromNote = () => {
  const navigation = createNavigation();
  const utils = render(
    React.createElement(AddReminderScreen, {
      route: {params: {noteId: 'server-note-1', noteTitle: '项目评审'}},
      navigation,
    }),
  );
  return {...utils, navigation};
};

describe('AddReminderScreen 从笔记创建提醒', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockIsNetworkConnected.mockResolvedValue(true);
  });

  test('展示关联笔记横幅并预填笔记标题', () => {
    const {getByTestId} = renderFromNote();

    expect(getByTestId('state.reminder.create.noteLink')).toBeTruthy();
    expect(getByTestId('input.reminder.title').props.value).toBe('项目评审');
  });

  test('联网时调用 createReminderFromNote，并调度本地通知后返回提醒列表', async () => {
    const {getByTestId, navigation} = renderFromNote();

    fireEvent.press(getByTestId('action.reminder.create'));

    await waitFor(() => {
      expect(mockCreateReminderFromNote).toHaveBeenCalledWith(
        expect.objectContaining({
          note_id: 'server-note-1',
          title: '项目评审',
        }),
      );
    });
    expect(mockCreateReminderFromNote).toHaveBeenCalledWith(
      expect.objectContaining({reminder_time: expect.any(String)}),
    );
    // 默认时间必须在未来 1 小时左右，否则后端会以「不能早于当前时间」拒绝
    const payload = mockCreateReminderFromNote.mock.calls[0][0];
    expect(new Date(payload.reminder_time).getTime()).toBeGreaterThan(Date.now());
    expect(reminderNotificationService.scheduleReminderNotification).toHaveBeenCalledWith(
      expect.objectContaining({id: 'reminder-from-note-1'}),
    );
    expect(navigation.navigate).toHaveBeenCalledWith('ReminderList');
  });

  test('离线时提示需要联网，不创建普通本地提醒', async () => {
    mockIsNetworkConnected.mockResolvedValueOnce(false);
    const {getByTestId} = renderFromNote();

    fireEvent.press(getByTestId('action.reminder.create'));

    await waitFor(() => {
      expect(getByTestId('state.reminder.createHint.warning')).toBeTruthy();
    });
    expect(mockCreateReminderFromNote).not.toHaveBeenCalled();
    expect(mockSaveOfflineReminder).not.toHaveBeenCalled();
  });
});
