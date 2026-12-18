/**
 * NA-EDIT-18：附件面板「插入图片 / 添加文件」接线。
 *
 * 只验证面板把选择结果交给 notesApi.uploadNoteAttachment，并把上传结果
 * （服务端 url 或本地 uri）回传给编辑器；真实上传/权限由设备验证。
 */
const React = require('react');
const { render, waitFor, fireEvent } = require('@testing-library/react-native');

const mockUploadNoteAttachment = jest.fn();
const mockLaunchImageLibrary = jest.fn();
const mockPickFile = jest.fn();

jest.mock('../../../../services/api/notesApi', () => ({
  __esModule: true,
  default: { uploadNoteAttachment: (...args) => mockUploadNoteAttachment(...args) },
}));

jest.mock('../../../../services/api/attachmentApi', () => ({
  getLocalNoteAttachments: jest.fn(async () => []),
  fetchNoteAttachments: jest.fn(async () => ({ attachments: [] })),
  deleteNoteAttachment: jest.fn(),
  downloadNoteAttachment: jest.fn(),
}));

jest.mock('../../../../navigation/navigationRef', () => ({
  navigate: jest.fn(),
}));

jest.mock('react-native-image-picker', () => ({
  launchImageLibrary: (...args) => mockLaunchImageLibrary(...args),
}));

jest.mock('react-native-document-picker', () => ({
  __esModule: true,
  default: {
    pick: (...args) => mockPickFile(...args),
    types: { allFiles: '*/*' },
    isCancel: () => false,
  },
}));

const AttachmentPanel = require('../AttachmentPanel').default;

const theme = { colors: { primary: '#2563EB', card: '#FFFFFF', text: '#111', textSecondary: '#666', border: '#ddd', error: '#DC2626' } };

const mount = props =>
  render(
    React.createElement(AttachmentPanel, {
      visible: true,
      noteId: 'note-1',
      onClose: jest.fn(),
      theme,
      navigation: { navigate: jest.fn() },
      ...props,
    }),
  );

describe('AttachmentPanel 插入附件', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockUploadNoteAttachment.mockResolvedValue({
      url: 'https://cdn.test/a.jpg',
      queued: false,
    });
  });

  it('选择图片后上传并把服务端 url 回传给编辑器', async () => {
    mockLaunchImageLibrary.mockResolvedValue({
      assets: [{ uri: 'file:///tmp/a.jpg', fileName: 'a.jpg', type: 'image/jpeg', fileSize: 12 }],
    });
    const onAttachmentInserted = jest.fn();

    const { getByTestId } = mount({ onAttachmentInserted });
    fireEvent.press(getByTestId('action.attachment.pickImage'));

    await waitFor(() => {
      expect(mockUploadNoteAttachment).toHaveBeenCalledWith(
        expect.objectContaining({ uri: 'file:///tmp/a.jpg', name: 'a.jpg', type: 'image/jpeg' }),
        'note-1',
      );
    });
    await waitFor(() => {
      expect(onAttachmentInserted).toHaveBeenCalledWith(
        expect.objectContaining({
          name: 'a.jpg',
          url: 'https://cdn.test/a.jpg',
          localUri: 'file:///tmp/a.jpg',
        }),
      );
    });
  });

  it('离线入队时退回本地 uri，仍允许插入正文', async () => {
    mockUploadNoteAttachment.mockResolvedValue({ success: true, queued: true });
    mockLaunchImageLibrary.mockResolvedValue({
      assets: [{ uri: 'file:///tmp/b.png', fileName: 'b.png', type: 'image/png' }],
    });
    const onAttachmentInserted = jest.fn();

    const { getByTestId } = mount({ onAttachmentInserted });
    fireEvent.press(getByTestId('action.attachment.pickImage'));

    await waitFor(() => {
      expect(onAttachmentInserted).toHaveBeenCalledWith(
        expect.objectContaining({ url: null, localUri: 'file:///tmp/b.png' }),
      );
    });
  });

  it('选择文件后上传并回传附件名', async () => {
    mockPickFile.mockResolvedValue({
      uri: 'file:///tmp/report.pdf',
      name: 'report.pdf',
      type: 'application/pdf',
      size: 99,
    });
    const onAttachmentInserted = jest.fn();

    const { getByTestId } = mount({ onAttachmentInserted });
    fireEvent.press(getByTestId('action.attachment.pickFile'));

    await waitFor(() => {
      expect(mockUploadNoteAttachment).toHaveBeenCalledWith(
        expect.objectContaining({ uri: 'file:///tmp/report.pdf', name: 'report.pdf' }),
        'note-1',
      );
    });
    await waitFor(() => {
      expect(onAttachmentInserted).toHaveBeenCalledWith(
        expect.objectContaining({ name: 'report.pdf' }),
      );
    });
  });

  it('用户取消选择时不上传', async () => {
    mockLaunchImageLibrary.mockResolvedValue({ didCancel: true, assets: [] });

    const { getByTestId } = mount({ onAttachmentInserted: jest.fn() });
    fireEvent.press(getByTestId('action.attachment.pickImage'));

    await waitFor(() => {
      expect(mockLaunchImageLibrary).toHaveBeenCalled();
    });
    expect(mockUploadNoteAttachment).not.toHaveBeenCalled();
  });
});
