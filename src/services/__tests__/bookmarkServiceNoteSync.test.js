/**
 * NA-DATA-09：PDF 书签随笔记同步。
 *
 * 服务端没有独立书签模型，书签存进笔记的 `pdfBookmarks`（JSON 字符串）：
 * - hydrateBookmarksFromNote：打开面板时把笔记里的书签补齐到本地，并按墓碑
 *   （`deleted: true`）删除本地同签名书签，让删除跨设备传播；
 * - syncBookmarksToNote：本地增删改后把整份列表写回笔记并进入同步队列；
 *   本地删掉的旧书签写成墓碑，保留 90 天。
 */
const mockPanelGetBookmarks = jest.fn();
const mockPanelAddBookmark = jest.fn();
const mockPanelDeleteBookmark = jest.fn();

jest.mock('../notes/bookmarkService', () => ({
  __esModule: true,
  default: {
    getBookmarks: (...args) => mockPanelGetBookmarks(...args),
    addBookmark: (...args) => mockPanelAddBookmark(...args),
    deleteBookmark: (...args) => mockPanelDeleteBookmark(...args),
  },
}));

const mockFindById = jest.fn();
jest.mock('../database/realmService', () => ({
  __esModule: true,
  default: {
    findById: (...args) => mockFindById(...args),
    getRealm: jest.fn(),
  },
}));

const mockMarkNotePendingSync = jest.fn();
jest.mock('../api/notesApi', () => ({
  __esModule: true,
  default: {
    markNotePendingSync: (...args) => mockMarkNotePendingSync(...args),
  },
}));

const {
  hydrateBookmarksFromNote,
  syncBookmarksToNote,
} = require('../bookmarkService');

const noteBookmarks = value =>
  typeof value === 'string' ? JSON.parse(value) : value;

describe('hydrateBookmarksFromNote（NA-DATA-09）', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    jest.spyOn(console, 'warn').mockImplementation(() => {});
  });

  afterEach(() => {
    console.warn.mockRestore();
  });

  it('把笔记里缺失的书签补进本地，重复项按 名称+页码+偏移 去重', async () => {
    mockPanelGetBookmarks.mockResolvedValue([
      { id: 'local-1', title: '第一章', pageNumber: 1, position: { offsetY: 0 } },
    ]);
    mockFindById.mockResolvedValue({
      _id: 'note-1',
      pdfBookmarks: JSON.stringify([
        { id: 'remote-1', name: '第一章', page: 1, offsetY: 0 },
        { id: 'remote-2', name: '第二章', page: 5, offsetY: 120, color: '#f00' },
      ]),
    });

    const added = await hydrateBookmarksFromNote('note-1', 'note-1');

    expect(mockFindById).toHaveBeenCalledWith('Note', 'note-1');
    expect(added).toBe(1);
    expect(mockPanelAddBookmark).toHaveBeenCalledTimes(1);
    expect(mockPanelAddBookmark).toHaveBeenCalledWith(
      'note-1',
      5,
      { offsetY: 120 },
      '第二章',
      '#f00',
    );
  });

  it('按墓碑删除本地同签名书签，且不再恢复同签名的普通条目', async () => {
    mockPanelGetBookmarks.mockResolvedValue([
      { id: 'local-1', title: '第一章', pageNumber: 1, position: { offsetY: 0 } },
      { id: 'local-2', title: '第二章', pageNumber: 5, position: { offsetY: 120 } },
    ]);
    mockFindById.mockResolvedValue({
      _id: 'note-1',
      pdfBookmarks: JSON.stringify([
        { name: '第一章', page: 1, offsetY: 0 },
        {
          name: '第二章',
          page: 5,
          offsetY: 120,
          deleted: true,
          deletedAt: '2026-12-10T00:00:00.000Z',
        },
      ]),
    });

    const added = await hydrateBookmarksFromNote('note-1', 'note-1');

    expect(added).toBe(0);
    expect(mockPanelDeleteBookmark).toHaveBeenCalledTimes(1);
    expect(mockPanelDeleteBookmark).toHaveBeenCalledWith('local-2');
    expect(mockPanelAddBookmark).not.toHaveBeenCalled();
  });

  it('删除本地书签失败时继续合并其余条目', async () => {
    mockPanelGetBookmarks.mockResolvedValue([
      { id: 'local-1', title: '旧书签', pageNumber: 2, position: { offsetY: 0 } },
    ]);
    mockPanelDeleteBookmark.mockRejectedValue(new Error('storage down'));
    mockFindById.mockResolvedValue({
      _id: 'note-1',
      pdfBookmarks: JSON.stringify([
        {
          name: '旧书签',
          page: 2,
          offsetY: 0,
          deleted: true,
          deletedAt: '2026-12-10T00:00:00.000Z',
        },
        { name: '新书签', page: 3, offsetY: 0 },
      ]),
    });

    const added = await hydrateBookmarksFromNote('note-1', 'note-1');

    expect(added).toBe(1);
    expect(mockPanelAddBookmark).toHaveBeenCalledWith(
      'note-1',
      3,
      { offsetY: 0 },
      '新书签',
      undefined,
    );
    expect(console.warn).toHaveBeenCalled();
  });

  it('笔记不存在、无书签或 JSON 损坏时返回 0 且不写本地', async () => {
    mockFindById.mockResolvedValue(null);
    expect(await hydrateBookmarksFromNote('note-1', 'note-1')).toBe(0);
    expect(mockPanelAddBookmark).not.toHaveBeenCalled();

    mockFindById.mockResolvedValue({ _id: 'note-1', pdfBookmarks: '' });
    expect(await hydrateBookmarksFromNote('note-1', 'note-1')).toBe(0);

    mockFindById.mockResolvedValue({ _id: 'note-1', pdfBookmarks: '{bad json' });
    expect(await hydrateBookmarksFromNote('note-1', 'note-1')).toBe(0);
    expect(mockPanelAddBookmark).not.toHaveBeenCalled();
    expect(console.warn).toHaveBeenCalled();
  });

  it('没有 noteId 时直接返回 0，不读 Realm', async () => {
    expect(await hydrateBookmarksFromNote('note-1', null)).toBe(0);
    expect(mockFindById).not.toHaveBeenCalled();
  });

  it('本地存储抛错时返回 0，不向上冒泡', async () => {
    mockFindById.mockResolvedValue({
      _id: 'note-1',
      pdfBookmarks: JSON.stringify([{ name: '第二章', page: 5 }]),
    });
    mockPanelGetBookmarks.mockRejectedValue(new Error('boom'));

    expect(await hydrateBookmarksFromNote('note-1', 'note-1')).toBe(0);
    expect(console.warn).toHaveBeenCalled();
  });
});

describe('syncBookmarksToNote（NA-DATA-09）', () => {
  const createdAt = new Date('2026-12-01T00:00:00.000Z').getTime();
  const localList = [
    {
      id: 'bm-1',
      title: '第一章',
      pageNumber: 2,
      position: { offsetY: 50 },
      color: '#00f',
      timestamp: '2026-12-01T00:00:00.000Z',
    },
  ];
  const expectedPayload = JSON.stringify([
    {
      id: 'bm-1',
      name: '第一章',
      page: 2,
      offsetY: 50,
      color: '#00f',
      createdAt,
    },
  ]);

  const realmService = require('../database/realmService').default;
  let note;
  let realm;

  beforeEach(() => {
    jest.clearAllMocks();
    jest.spyOn(console, 'warn').mockImplementation(() => {});
    mockPanelGetBookmarks.mockResolvedValue(localList);
    mockMarkNotePendingSync.mockResolvedValue({ queued: true });
    note = { _id: 'note-1', pdfBookmarks: '[]' };
    realm = {
      objectForPrimaryKey: jest.fn((schema, id) =>
        schema === 'Note' && id === 'note-1' ? note : null,
      ),
      write: jest.fn(fn => fn()),
    };
    realmService.getRealm.mockResolvedValue(realm);
  });

  afterEach(() => {
    console.warn.mockRestore();
  });

  it('列表有变化时写入 Realm 并以固定 queueKey 入队（不直接 PUT）', async () => {
    const written = await syncBookmarksToNote('note-1', 'note-1');

    expect(written).toBe(true);
    expect(note.pdfBookmarks).toBe(expectedPayload);
    expect(mockMarkNotePendingSync).toHaveBeenCalledWith('note-1', {
      queueKey: 'pdf_bookmarks',
    });
  });

  it('内容相同（字符串或数组形态）时不写也不入队', async () => {
    note.pdfBookmarks = expectedPayload;
    expect(await syncBookmarksToNote('note-1', 'note-1')).toBe(false);

    note.pdfBookmarks = noteBookmarks(expectedPayload);
    expect(await syncBookmarksToNote('note-1', 'note-1')).toBe(false);

    expect(realm.write).not.toHaveBeenCalled();
    expect(mockMarkNotePendingSync).not.toHaveBeenCalled();
  });

  it('本地删掉的书签写成墓碑，已有墓碑原样保留', async () => {
    const keptDeletedAt = new Date(Date.now() - 60 * 1000).toISOString();
    note.pdfBookmarks = JSON.stringify([
      {
        id: 'remote-1',
        name: '第一章',
        page: 2,
        offsetY: 50,
        color: '#00f',
        createdAt,
      },
      {
        id: 'remote-2',
        name: '第二章',
        page: 6,
        offsetY: 0,
        color: '#FFD700',
        createdAt,
      },
      {
        id: 'remote-old',
        name: '早已删除',
        page: 9,
        offsetY: 0,
        color: '#FFD700',
        createdAt,
        deleted: true,
        deletedAt: keptDeletedAt,
      },
    ]);

    const written = await syncBookmarksToNote('note-1', 'note-1');

    expect(written).toBe(true);
    const payload = noteBookmarks(note.pdfBookmarks);
    expect(payload).toHaveLength(3);
    expect(payload[0].name).toBe('第一章');
    expect(payload[0].deleted).toBeUndefined();
    const removed = payload.find(item => item.name === '第二章');
    expect(removed).toMatchObject({
      name: '第二章',
      page: 6,
      offsetY: 0,
      deleted: true,
    });
    expect(typeof removed.deletedAt).toBe('string');
    const kept = payload.find(item => item.name === '早已删除');
    expect(kept.deletedAt).toBe(keptDeletedAt);
  });

  it('本地重新添加同签名书签时移除对应墓碑', async () => {
    note.pdfBookmarks = JSON.stringify([
      {
        id: 'remote-1',
        name: '第一章',
        page: 2,
        offsetY: 50,
        color: '#FFD700',
        createdAt,
        deleted: true,
        deletedAt: new Date(Date.now() - 60 * 1000).toISOString(),
      },
    ]);

    expect(await syncBookmarksToNote('note-1', 'note-1')).toBe(true);

    const payload = noteBookmarks(note.pdfBookmarks);
    expect(payload).toHaveLength(1);
    expect(payload[0].deleted).toBeUndefined();
    expect(payload[0].name).toBe('第一章');
  });

  it('墓碑与本地列表都未变化时不重复写入', async () => {
    const live = JSON.parse(expectedPayload)[0];
    const tombstone = {
      id: 'remote-2',
      name: '第二章',
      page: 6,
      offsetY: 0,
      color: '#FFD700',
      createdAt,
      deleted: true,
      deletedAt: new Date(Date.now() - 60 * 1000).toISOString(),
    };
    note.pdfBookmarks = JSON.stringify([live, tombstone]);

    expect(await syncBookmarksToNote('note-1', 'note-1')).toBe(false);
    expect(realm.write).not.toHaveBeenCalled();
    expect(mockMarkNotePendingSync).not.toHaveBeenCalled();
  });

  it('超过 90 天的墓碑不再下发', async () => {
    note.pdfBookmarks = JSON.stringify([
      {
        id: 'remote-old',
        name: '过期书签',
        page: 1,
        offsetY: 0,
        color: '#FFD700',
        createdAt,
        deleted: true,
        deletedAt: new Date(
          Date.now() - 91 * 24 * 60 * 60 * 1000,
        ).toISOString(),
      },
    ]);

    expect(await syncBookmarksToNote('note-1', 'note-1')).toBe(true);

    const payload = noteBookmarks(note.pdfBookmarks);
    expect(payload.some(item => item.deleted === true)).toBe(false);
    expect(payload).toHaveLength(1);
  });

  it('笔记不存在时不写也不入队', async () => {
    note = null;
    expect(await syncBookmarksToNote('note-1', 'note-1')).toBe(false);
    expect(realm.write).not.toHaveBeenCalled();
    expect(mockMarkNotePendingSync).not.toHaveBeenCalled();
  });

  it('入队失败时返回 false 并告警', async () => {
    mockMarkNotePendingSync.mockRejectedValue(new Error('queue down'));
    expect(await syncBookmarksToNote('note-1', 'note-1')).toBe(false);
    expect(console.warn).toHaveBeenCalled();
  });

  it('同一 docId 没有对应 noteId 时不写笔记', async () => {
    expect(await syncBookmarksToNote('note-1', null)).toBe(false);
    expect(realmService.getRealm).not.toHaveBeenCalled();
    expect(mockMarkNotePendingSync).not.toHaveBeenCalled();
  });
});
