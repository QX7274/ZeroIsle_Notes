const mockNavigate = jest.fn();
const mockNavigateHomeStackScreen = jest.fn();

jest.mock('../../../navigation/navigationRef', () => ({
  navigate: (...args) => mockNavigate(...args),
  navigateHomeStackScreen: (...args) => mockNavigateHomeStackScreen(...args),
}));

jest.mock('../../notes/textNoteService', () => ({
  createBlankTextNote: jest.fn(),
}));

jest.mock('../../notes/dailyNoteService', () => ({
  openOrCreateDailyNote: jest.fn(),
}));

const mockClipboardGetString = jest.fn(async () => '剪贴板第一行\n第二行');
jest.mock('@react-native-clipboard/clipboard', () => ({
  __esModule: true,
  default: { getString: (...args) => mockClipboardGetString(...args), setString: jest.fn() },
}));

jest.mock('../commandBus', () => ({
  dispatchHomeCommand: jest.fn(),
}));

const { createBlankTextNote } = require('../../notes/textNoteService');
const { openOrCreateDailyNote } = require('../../notes/dailyNoteService');
const { dispatchHomeCommand } = require('../commandBus');
const { executeCommand } = require('../commandExecutor');

describe('commandExecutor', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  test('自定义模板命令渲染变量、创建 Markdown 笔记并打开编辑器', async () => {
    createBlankTextNote.mockResolvedValue({
      id: 'n1',
      title: '2026-12-28 周报',
      note: { _id: 'n1', title: '2026-12-28 周报' },
    });
    const now = new Date(2026, 11, 28, 10, 30);
    await executeCommand({
      id: 'custom:a',
      action: {
        type: 'create-note-from-template',
        template: {
          title: '{{date}} 周报',
          content: '# {{date}} {{weekday}} {{time}}\n# {{title}}',
          tags: ['工作'],
        },
      },
    }, { now });
    expect(createBlankTextNote).toHaveBeenCalledWith({
      title: '2026-12-28 周报',
      content: '# 2026-12-28 周一 10:30\n# 2026-12-28 周报',
      noteType: 'markdown',
      tags: ['工作'],
    });
    expect(mockNavigateHomeStackScreen).toHaveBeenCalledWith('NoteEditor', {
      noteId: 'n1',
      title: '2026-12-28 周报',
    });
  });

  test('createTextNote 直接创建并跳转', async () => {
    createBlankTextNote.mockResolvedValue({ id: 'n2', title: '未命名笔记' });
    await executeCommand({ action: { type: 'handler', handler: 'createTextNote' } });
    expect(createBlankTextNote).toHaveBeenCalledWith({});
    expect(mockNavigateHomeStackScreen).toHaveBeenCalledWith('NoteEditor', {
      noteId: 'n2',
      title: '未命名笔记',
    });
  });

  test('openDailyNote 创建/打开今日笔记并跳转', async () => {
    openOrCreateDailyNote.mockResolvedValue({
      id: 'daily-1',
      title: '2026-12-28',
      note: { _id: 'daily-1' },
      created: true,
    });
    await executeCommand({ action: { type: 'handler', handler: 'openDailyNote' } });
    expect(mockNavigateHomeStackScreen).toHaveBeenCalledWith('NoteEditor', {
      noteId: 'daily-1',
      title: '2026-12-28',
    });
  });

  test('首页弹窗类动作切回首页并派发给 HomeScreen', async () => {
    await executeCommand({ action: { type: 'handler', handler: 'openTemplatePicker' } });
    expect(mockNavigate).toHaveBeenCalledWith('MainTabs', {
      screen: 'HomeStack',
      params: { screen: 'Home' },
    });
    expect(dispatchHomeCommand).toHaveBeenCalledWith({
      type: 'handler',
      handler: 'openTemplatePicker',
    });
  });

  test('home-route、home-filter、tab、tab-route 导航', async () => {
    await executeCommand({ action: { type: 'home-route', route: 'Search' } });
    expect(mockNavigateHomeStackScreen).toHaveBeenCalledWith('Search');

    await executeCommand({ action: { type: 'home-filter', filter: 'favorite' } });
    expect(dispatchHomeCommand).toHaveBeenCalledWith({ type: 'home-filter', filter: 'favorite' });

    await executeCommand({ action: { type: 'tab', tab: 'AIAssistant' } });
    expect(mockNavigate).toHaveBeenCalledWith('MainTabs', { screen: 'AIAssistant' });

    await executeCommand({ action: { type: 'tab-route', tab: 'Profile', route: 'BackupCenter' } });
    expect(mockNavigate).toHaveBeenCalledWith('MainTabs', {
      screen: 'Profile',
      params: { screen: 'BackupCenter' },
    });
  });

  test('open-search 预填关键词打开搜索页', async () => {
    await executeCommand({ action: { type: 'open-search', query: '  周报  ' } });
    expect(mockNavigateHomeStackScreen).toHaveBeenCalledWith('Search', { query: '周报' });
    mockNavigateHomeStackScreen.mockClear();
    await executeCommand({ action: { type: 'open-search', query: '' } });
    expect(mockNavigateHomeStackScreen).toHaveBeenCalledWith('Search', undefined);
  });

  test('无效 action 抛出错误', async () => {
    await expect(executeCommand({ action: { type: 'unknown' } })).rejects.toThrow('不支持的命令类型');
    await expect(executeCommand({})).rejects.toThrow('无效的命令');
  });
});


describe('commandExecutor 剪贴板捕获', () => {
  test('从剪贴板创建 Markdown 笔记并打开编辑器', async () => {
    createBlankTextNote.mockResolvedValue({ id: 'clip-1', title: '剪贴板第一行' });
    await executeCommand({ action: { type: 'handler', handler: 'createFromClipboard' } });
    expect(createBlankTextNote).toHaveBeenCalledWith({
      title: '剪贴板第一行',
      content: '剪贴板第一行\n第二行',
      noteType: 'markdown',
    });
    expect(mockNavigateHomeStackScreen).toHaveBeenCalledWith('NoteEditor', {
      noteId: 'clip-1',
      title: '剪贴板第一行',
    });
  });

  test('剪贴板为空时抛出明确错误', async () => {
    mockClipboardGetString.mockResolvedValueOnce('   ');
    await expect(
      executeCommand({ action: { type: 'handler', handler: 'createFromClipboard' } }),
    ).rejects.toThrow('剪贴板为空');
  });
});
