/**
 * uploadService 废弃桩测试：上传类方法应拒绝，队列查询安全降级。
 */
import uploadService from '../uploadService';

describe('uploadService (deprecated stub)', () => {
  it('initialize 直接 resolve', async () => {
    await expect(uploadService.initialize()).resolves.toBeUndefined();
  });

  it('uploadData 会明确 reject', async () => {
    await expect(uploadService.uploadData('notes', '1', { a: 1 })).rejects.toThrow(
      /chunkedUploadService/
    );
  });

  it('uploadFile 会明确 reject', async () => {
    await expect(uploadService.uploadFile('/tmp/a.jpg', 'notes', '1')).rejects.toThrow(
      /chunkedUploadService/
    );
  });

  it('processUploadQueue 会明确 reject', async () => {
    await expect(uploadService.processUploadQueue()).rejects.toThrow(/chunkedUploadService/);
  });

  it('队列查询方法安全降级', async () => {
    await expect(uploadService.getUploadQueue()).resolves.toEqual([]);
    await expect(uploadService.clearUploadQueue()).resolves.toBe(true);
    await expect(uploadService.removeFromUploadQueue('x')).resolves.toBe(false);
  });
});
