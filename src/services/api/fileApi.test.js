/**
 * fileApi 废弃桩测试：所有方法都应显式拒绝，并指向真实的分片上传服务。
 */
import fileApi from './fileApi';

describe('fileApi (deprecated stub)', () => {
  const methods = [
    'getFiles',
    'getFile',
    'uploadFile',
    'updateFile',
    'deleteFile',
    'downloadFile',
    'getNoteFiles',
  ];

  it('标记为废弃', () => {
    expect(fileApi.__deprecated).toBe(true);
  });

  it.each(methods)('%s 会明确 reject 并指向 chunkedUploadService', async method => {
    await expect(fileApi[method]()).rejects.toThrow(/chunkedUploadService/);
  });

  it('不再静默成功（不会返回 success:true）', async () => {
    await expect(fileApi.getFile('1')).rejects.toThrow();
    await expect(fileApi.getFiles()).rejects.toThrow();
  });
});
