/**
 * TemplatePickerModal 服务端模板行为（NA-DATA-10）。
 *
 * 内置模板必须始终可用；服务端模板加载失败要显示可重试错误，
 * 不能伪装成「没有模板」。
 */
const React = require('react');
const { render, fireEvent, waitFor } = require('@testing-library/react-native');
const { Alert } = require('react-native');

const mockGetTemplates = jest.fn();
const mockDeleteTemplate = jest.fn();

jest.mock('../../../services/api/templateApi', () => ({
  __esModule: true,
  default: {
    getTemplates: (...args) => mockGetTemplates(...args),
    deleteTemplate: (...args) => mockDeleteTemplate(...args),
  },
}));

jest.mock('../../../context/ThemeContext', () => ({
  useTheme: () => ({
    colors: {
      background: '#FFFFFF',
      surface: '#F5F5F5',
      text: '#111111',
      textSecondary: '#666666',
      primary: '#2563EB',
      border: '#DDDDDD',
      error: '#DC2626',
    },
  }),
}));

const TemplatePickerModal =
  require('../TemplatePickerModal').default;

const renderPicker = (props = {}) => {
  const onSelectTemplate = jest.fn();
  const onClose = jest.fn();
  const utils = render(
    React.createElement(TemplatePickerModal, {
      visible: true,
      onClose,
      onSelectTemplate,
      ...props,
    }),
  );
  return { ...utils, onSelectTemplate, onClose };
};

describe('TemplatePickerModal 服务端模板', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  test('加载并选择服务端模板时带上 serverId 与自定义标题', async () => {
    mockGetTemplates.mockResolvedValue([
      {
        id: 's1',
        title: '我的周报',
        description: '',
        content: '# 周报',
        template_type: 'weekly',
      },
    ]);
    const { getByTestId, getByText, onSelectTemplate } = renderPicker();

    await waitFor(() => expect(getByText('我的周报')).toBeTruthy());

    fireEvent.press(getByTestId('item.noteTemplatePicker.server:s1'));
    fireEvent.changeText(
      getByTestId('input.noteTemplatePicker.title'),
      '  本周周报  ',
    );
    fireEvent.press(getByTestId('action.noteTemplatePicker.confirm'));

    expect(onSelectTemplate).toHaveBeenCalledWith(
      expect.objectContaining({
        serverId: 's1',
        source: 'server',
        title: '本周周报',
        content: '# 周报',
      }),
    );
  });

  test('加载失败时保留内置模板并显示可重试错误', async () => {
    mockGetTemplates
      .mockRejectedValueOnce(new Error('离线状态下无法使用服务端模板'))
      .mockResolvedValueOnce([
        {
          id: 's2',
          title: '重新加载的模板',
          description: '恢复',
          content: '# x',
          template_type: 'note',
        },
      ]);
    const { getByTestId, getByText, queryByText } = renderPicker();

    await waitFor(() =>
      expect(getByText('离线状态下无法使用服务端模板')).toBeTruthy(),
    );
    // 内置模板不被错误态吞掉。
    expect(getByText('会议纪要')).toBeTruthy();

    fireEvent.press(getByTestId('action.noteTemplatePicker.retry'));

    await waitFor(() => expect(getByText('重新加载的模板')).toBeTruthy());
    expect(queryByText('离线状态下无法使用服务端模板')).toBeNull();
    expect(mockGetTemplates).toHaveBeenCalledTimes(2);
  });

  test('没有服务端模板时提示创建入口', async () => {
    mockGetTemplates.mockResolvedValue([]);
    const { getByTestId } = renderPicker();

    await waitFor(() =>
      expect(getByTestId('hint.noteTemplatePicker.noServerTemplates')).toBeTruthy(),
    );
  });

  test('确认删除后移除模板并显示结果', async () => {
    mockGetTemplates.mockResolvedValue([
      {
        id: 's3',
        title: '待删模板',
        description: '旧',
        content: '# 旧',
        template_type: 'note',
      },
    ]);
    mockDeleteTemplate.mockResolvedValue({ success: true });
    const alertSpy = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
    const { getByTestId, getByText, queryByText } = renderPicker();

    await waitFor(() => expect(getByText('待删模板')).toBeTruthy());

    fireEvent.press(getByTestId('action.noteTemplatePicker.delete.s3'));
    expect(alertSpy).toHaveBeenCalled();
    const buttons = alertSpy.mock.calls[0][2];
    await buttons[1].onPress();

    await waitFor(() =>
      expect(mockDeleteTemplate).toHaveBeenCalledWith('s3'),
    );
    await waitFor(() => expect(queryByText('待删模板')).toBeNull());
    expect(getByTestId('status.noteTemplatePicker.serverNotice').props.children).toBe(
      '模板已删除',
    );
    alertSpy.mockRestore();
  });

  test('删除失败时保留模板并提示', async () => {
    mockGetTemplates.mockResolvedValue([
      {
        id: 's4',
        title: '删不掉的模板',
        description: '',
        content: '# x',
        template_type: 'note',
      },
    ]);
    mockDeleteTemplate.mockRejectedValue(new Error('网络不可用'));
    const alertSpy = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
    const { getByTestId, getByText } = renderPicker();

    await waitFor(() => expect(getByText('删不掉的模板')).toBeTruthy());
    fireEvent.press(getByTestId('action.noteTemplatePicker.delete.s4'));
    const buttons = alertSpy.mock.calls[0][2];
    await buttons[1].onPress();

    await waitFor(() =>
      expect(alertSpy).toHaveBeenCalledWith('删除模板失败', '网络不可用'),
    );
    expect(getByText('删不掉的模板')).toBeTruthy();
    alertSpy.mockRestore();
  });
});
