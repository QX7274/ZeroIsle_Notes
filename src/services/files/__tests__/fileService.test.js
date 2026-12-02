const mockStartUpload = jest.fn();

jest.mock('../chunkedUploadService', () => ({
  __esModule: true,
  chunkedUploadService: { startUpload: mockStartUpload },
}));

jest.mock('../../../utils/logService', () => ({
  logService: {
    info: jest.fn(),
    warn: jest.fn(),
    error: jest.fn(),
  },
}));

jest.mock('react-native-fs', () => ({
  DocumentDirectoryPath: '/documents',
  stat: jest.fn(),
  downloadFile: jest.fn(),
}));

jest.mock('react-native-pdf', () => ({}));
jest.mock('react-native-share', () => ({ __esModule: true, default: {} }));

const RNFS = require('react-native-fs');
const { fileService } = require('../fileService');

describe('fileService upload strategy', () => {
  beforeEach(() => {
    mockStartUpload.mockReset();
    RNFS.stat.mockReset();
    RNFS.downloadFile.mockReset();
  });

  it('routes small files through the server chunked upload instead of Firebase', async () => {
    mockStartUpload.mockResolvedValue({ success: true, fileId: 'file-1', remoteUrl: 'https://cdn/file-1' });

    const result = await fileService.uploadFile({
      uri: 'file:///tmp/small.pdf',
      name: 'small.pdf',
      type: 'application/pdf',
      size: 1024,
    });

    expect(mockStartUpload).toHaveBeenCalledWith(expect.objectContaining({
      uri: 'file:///tmp/small.pdf',
      name: 'small.pdf',
      type: 'application/pdf',
      size: 1024,
    }));
    expect(result).toMatchObject({
      success: true,
      strategy: 'chunked',
      fileId: 'file-1',
      remoteUrl: 'https://cdn/file-1',
    });
  });

  it('surfaces server upload failures as UploadError instead of reporting success', async () => {
    mockStartUpload.mockResolvedValue({ success: false, status: 500, code: 3001, message: '存储不可用' });

    await expect(fileService.uploadFile({
      uri: 'file:///tmp/fail.pdf',
      name: 'fail.pdf',
      size: 2048,
    })).rejects.toMatchObject({
      name: 'UploadError',
      status: 500,
      code: 3001,
      message: '存储不可用',
    });
  });

  it('keeps uploadFileToFirebase as a chunked-upload alias using the real file size', async () => {
    RNFS.stat.mockResolvedValue({ size: 4096 });
    mockStartUpload.mockResolvedValue({ success: true, url: 'https://cdn/legacy.pdf' });

    const url = await fileService.uploadFileToFirebase('/tmp/legacy.pdf', 'files/legacy.pdf');

    expect(mockStartUpload).toHaveBeenCalledWith(expect.objectContaining({
      uri: '/tmp/legacy.pdf',
      name: 'legacy.pdf',
      size: 4096,
    }));
    expect(url).toBe('https://cdn/legacy.pdf');
  });

  it('rejects non-http download paths instead of pretending a local file was downloaded', async () => {
    await expect(fileService.downloadFileFromFirebase('/local/path.pdf', '/documents/out.pdf'))
      .rejects.toMatchObject({ name: 'DownloadError' });
    expect(RNFS.downloadFile).not.toHaveBeenCalled();
  });
});
