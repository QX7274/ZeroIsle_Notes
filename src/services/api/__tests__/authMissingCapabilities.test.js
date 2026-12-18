/**
 * authApi / userApi 的缺失能力与第三方解绑契约。
 *
 * 覆盖：
 * 1) 后端不存在的能力（独立验证重置码）必须显式 reject，绝不静默成功；
 * 2) 解绑在提供绑定记录 id 时打到 DELETE /auth/third-party/{id}/unbind/；
 * 3) 无 id 时走 AUD-G-006 新增的 POST /auth/third-party/unbind/（按 provider）。
 */
import authApi from '../authApi';
import userApi from '../userApi';
import apiClient from '../apiClient';

jest.mock('../apiClient', () => ({
  __esModule: true,
  default: {
    get: jest.fn(),
    post: jest.fn(),
    put: jest.fn(),
    patch: jest.fn(),
    delete: jest.fn(),
  },
}));

jest.mock('../../../config', () => ({ __esModule: true, API_URL: 'http://test.local' }));
jest.mock('../../../config/api', () => ({
  __esModule: true,
  API_ENDPOINTS: { AUTH: {} },
}));
jest.mock('../../database/realmService', () => ({ __esModule: true, default: {} }));
jest.mock('../../auth/tokenService', () => ({ __esModule: true, default: {} }));
jest.mock('../../auth/authStorage', () => ({ __esModule: true, default: {} }));
jest.mock('../../auth/authUtils', () => ({
  __esModule: true,
  saveAuthInfo: jest.fn(),
  clearAuthInfo: jest.fn(),
}));
jest.mock('../../networkErrorService', () => ({ __esModule: true, default: {} }));
jest.mock('../../network/networkService', () => ({ __esModule: true, default: {} }));

describe('authApi', () => {
  beforeEach(() => jest.clearAllMocks());

  it('verifyResetCode 明确 reject（后端无独立校验接口）', async () => {
    await expect(authApi.verifyResetCode({ email: 'a@b.com', code: '123456' })).rejects.toThrow(
      /password\/reset/
    );
    expect(apiClient.post).not.toHaveBeenCalled();
  });

  it('unbindWechat 无 bindingId 时按 provider 调用解绑端点', async () => {
    apiClient.post.mockResolvedValueOnce({ status: '账号已解绑' });
    await expect(authApi.unbindWechat()).resolves.toMatchObject({ success: true });
    expect(apiClient.post).toHaveBeenCalledWith('/auth/third-party/unbind/', {
      provider: 'wechat',
    });
    expect(apiClient.delete).not.toHaveBeenCalled();
  });

  it('unbindWechat 带 bindingId 时请求真实解绑 URL', async () => {
    apiClient.delete.mockResolvedValueOnce({ data: { ok: true } });
    await authApi.unbindWechat(42);
    expect(apiClient.delete).toHaveBeenCalledWith('/auth/third-party/42/unbind/');
  });

  it('unbindQQ 无 bindingId 时按 provider 调用解绑端点', async () => {
    apiClient.post.mockResolvedValueOnce({ status: '账号已解绑' });
    await authApi.unbindQQ();
    expect(apiClient.post).toHaveBeenCalledWith('/auth/third-party/unbind/', {
      provider: 'qq',
    });
  });
});

describe('userApi', () => {
  beforeEach(() => jest.clearAllMocks());

  it('getThirdPartyAccounts 读取当前用户绑定列表', async () => {
    apiClient.get.mockResolvedValueOnce([{ id: 'b-1', provider: 'qq' }]);
    const result = await userApi.getThirdPartyAccounts();
    expect(result.success).toBe(true);
    expect(result.data).toEqual([{ id: 'b-1', provider: 'qq' }]);
    expect(apiClient.get).toHaveBeenCalledWith('/auth/third-party/my_accounts/');
  });

  it('unbindWechat 无 bindingId 时按 provider 调用解绑端点', async () => {
    apiClient.post.mockResolvedValueOnce({ status: '账号已解绑' });
    await expect(userApi.unbindWechat()).resolves.toMatchObject({ success: true });
    expect(apiClient.post).toHaveBeenCalledWith('/auth/third-party/unbind/', {
      provider: 'wechat',
    });
  });

  it('unbindQQ 带 bindingId 时请求真实解绑 URL', async () => {
    apiClient.delete.mockResolvedValueOnce({ data: { ok: true } });
    await userApi.unbindQQ(7);
    expect(apiClient.delete).toHaveBeenCalledWith('/auth/third-party/7/unbind/');
  });
});
