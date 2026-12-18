/**
 * 历史版本抽屉（NA-UX-08/10/16/VER-02）：主题取色、平板宽度上限、
 * 无障碍标签与恢复回调；远程/本地版本分区并列与同源选择约束。
 */
const React = require('react');
const { render, fireEvent, waitFor } = require('@testing-library/react-native');
const mockRN = require('react-native');

jest.mock('../../../../services/api/noteVersionApi', () => ({
  getVersions: jest.fn(),
}));

jest.mock('../../../../services/api/notesApi', () => ({
  __esModule: true,
  default: { getNoteHistory: jest.fn() },
}));

const { getVersions } = require('../../../../services/api/noteVersionApi');
const notesApi = require('../../../../services/api/notesApi').default;
const VersionHistoryDrawer = require('../VersionHistoryDrawer').default;
const {
  VersionHistoryRow,
  buildVersionRows,
  updateVersionSelection,
  LOCAL_PAGE_SIZE,
} = require('../VersionHistoryDrawer');

const DARK_THEME = {
  colors: {
    background: '#101010',
    card: '#181818',
    text: '#FAFAFA',
    textSecondary: '#AAAAAA',
    border: '#333333',
    primary: '#7C9CFF',
    error: '#FF6B6B',
    onPrimary: '#0A0A0A',
  },
};

const LOCAL_VERSIONS = [
  { version_id: 'local-3', version_number: 3, description: '本地三次' },
  { version_id: 'local-2', version_number: 2, description: '本地二次' },
  { version_id: 'local-1', version_number: 1, description: '本地首次' },
];

const VERSIONS = [
  {
    version_id: 'v1',
    version_number: 1,
    description: '首次保存',
    created_at: '2026-12-01T10:00:00Z',
  },
  {
    version_id: 'v2',
    version_number: 2,
    description: '二次保存',
    created_at: '2026-12-02T10:00:00Z',
  },
];

// jestSetup 把 StyleSheet.flatten 桩成恒等函数，这里自己摊平数组样式。
const flattenStyle = (style) =>
  Array.isArray(style)
    ? Object.assign({}, ...style.map(flattenStyle))
    : style || {};

const renderDrawer = (props = {}) =>
  render(
    <VersionHistoryDrawer
      noteId="note-1"
      visible
      onRequestClose={jest.fn()}
      onRestore={jest.fn()}
      onCompare={jest.fn()}
      theme={DARK_THEME}
      {...props}
    />,
  );

describe('VersionHistoryDrawer', () => {
  const originalUseWindowDimensions = mockRN.useWindowDimensions;

  beforeEach(() => {
    getVersions.mockResolvedValue({
      items: VERSIONS,
      total: VERSIONS.length,
      page: 1,
      pageSize: 20,
    });
    notesApi.getNoteHistory.mockResolvedValue([]);
  });

  afterEach(() => {
    mockRN.useWindowDimensions = originalUseWindowDimensions;
    jest.clearAllMocks();
  });

  test('暗色主题下抽屉使用主题色，而非写死白底', async () => {
    const { getByTestId, getByText } = renderDrawer();
    await waitFor(() =>
      expect(getByTestId('overlay.versionHistory.panel')).toBeTruthy(),
    );

    const panelStyle = flattenStyle(
      getByTestId('overlay.versionHistory.panel').props.style,
    );
    expect(panelStyle.backgroundColor).toBe('#181818');
    expect(panelStyle.borderColor).toBe('#333333');

    expect(getByText('历史版本').props.style).toEqual(
      expect.objectContaining({ color: '#FAFAFA' }),
    );
  });

  test('平板 1024 宽时抽屉宽度封顶 520', async () => {
    mockRN.useWindowDimensions = () => ({
      width: 1024,
      height: 768,
      scale: 1,
      fontScale: 1,
    });
    const { getByTestId } = renderDrawer();
    await waitFor(() => expect(getByTestId('overlay.versionHistory.panel')).toBeTruthy());
    const flattened = flattenStyle(
      getByTestId('overlay.versionHistory.panel').props.style,
    );
    expect(flattened.width).toBe(520);
  });

  test('远程与本地版本分区并列，第 2 页不再重复本地分区（NA-VER-02）', () => {
    const pageOne = buildVersionRows({
      remoteItems: VERSIONS,
      localItems: LOCAL_VERSIONS,
      remoteTotal: 25,
      localTotal: LOCAL_VERSIONS.length,
      page: 1,
    });
    expect(pageOne[0]).toEqual(
      expect.objectContaining({ kind: 'section', title: '远程版本' }),
    );
    expect(pageOne.filter(item => item.source === 'remote')).toHaveLength(2);
    expect(
      pageOne.find(item => item.kind === 'section' && item.title === '本地备份'),
    ).toBeTruthy();
    expect(pageOne.filter(item => item.source === 'local')).toHaveLength(3);

    const pageTwo = buildVersionRows({
      remoteItems: VERSIONS,
      localItems: LOCAL_VERSIONS,
      remoteTotal: 25,
      localTotal: LOCAL_VERSIONS.length,
      page: 2,
    });
    expect(pageTwo.filter(item => item.kind === 'section')).toHaveLength(1);
    expect(pageTwo.filter(item => item.source === 'local')).toHaveLength(0);
  });

  test('本地备份超过首屏上限时给出加载更多，本地-only 模式仍按页切片', () => {
    const manyLocal = Array.from({ length: LOCAL_PAGE_SIZE + 3 }, (_, index) => ({
      version_id: `local-${index}`,
      version_number: index + 1,
      source: 'local',
    }));
    const rows = buildVersionRows({
      remoteItems: [],
      localItems: manyLocal,
      localTotal: manyLocal.length,
      page: 1,
    });
    expect(rows[0]).toEqual(
      expect.objectContaining({ kind: 'section', title: '本地备份' }),
    );
    expect(rows.filter(item => item.kind === 'localMore')).toEqual([
      expect.objectContaining({ hiddenCount: 3 }),
    ]);

    const localOnly = buildVersionRows({
      localItems: manyLocal.slice(0, 5),
      localTotal: manyLocal.length,
      localOnly: true,
    });
    expect(localOnly.filter(item => item.source === 'local')).toHaveLength(5);
    expect(localOnly.some(item => item.kind === 'localMore')).toBe(false);
  });

  test('选择只允许同一来源，跨分区选择会替换旧选择（NA-VER-02）', () => {
    let selected = updateVersionSelection([], 'v1', 'remote');
    expect(selected).toEqual([{ id: 'v1', source: 'remote' }]);

    selected = updateVersionSelection(selected, 'v2', 'remote');
    expect(selected).toEqual([
      { id: 'v1', source: 'remote' },
      { id: 'v2', source: 'remote' },
    ]);

    selected = updateVersionSelection(selected, 'local-1', 'local');
    expect(selected).toEqual([{ id: 'local-1', source: 'local' }]);

    selected = updateVersionSelection(selected, 'local-2', 'local');
    selected = updateVersionSelection(selected, 'local-3', 'local');
    expect(selected).toEqual([
      { id: 'local-2', source: 'local' },
      { id: 'local-3', source: 'local' },
    ]);

    selected = updateVersionSelection(selected, 'local-2', 'local');
    expect(selected).toEqual([{ id: 'local-3', source: 'local' }]);
  });

  test('远程版本非空时仍加载本地备份以分区展示', async () => {
    notesApi.getNoteHistory.mockResolvedValue(LOCAL_VERSIONS);
    const { getByTestId } = renderDrawer();
    await waitFor(() =>
      expect(getByTestId('overlay.versionHistory.panel')).toBeTruthy(),
    );
    await waitFor(() =>
      expect(notesApi.getNoteHistory).toHaveBeenCalledWith('note-1'),
    );
  });

  test('版本行提供无障碍标签，恢复按钮使用主题 error 色并可回调', () => {
    const onRestore = jest.fn();
    const onToggle = jest.fn();
    const palette = {
      card: '#181818',
      text: '#FAFAFA',
      textSecondary: '#AAAAAA',
      border: '#333333',
      primary: '#7C9CFF',
      error: '#FF6B6B',
      onPrimary: '#0A0A0A',
    };
    const { getByLabelText, getByTestId } = render(
      <VersionHistoryRow
        item={VERSIONS[0]}
        isSelected={false}
        palette={palette}
        onToggle={onToggle}
        onRestore={onRestore}
      />,
    );

    const row = getByLabelText('版本 1');
    expect(row.props.accessibilityState).toEqual({ selected: false });
    expect(getByTestId('item.versionHistory.v1')).toBeTruthy();

    const restore = getByLabelText('恢复版本 1');
    expect(restore.props.style.backgroundColor).toBe('#FF6B6B14');
    fireEvent.press(restore);
    expect(onRestore).toHaveBeenCalledTimes(1);
    expect(onToggle).not.toHaveBeenCalled();
  });
});
