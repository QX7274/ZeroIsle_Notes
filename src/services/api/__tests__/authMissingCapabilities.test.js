/**
 * 缺失能力测试：authApi / userApi 的验证码校验与第三方解绑。
 *
 * 覆盖两点：
 * 1) 后端不存在的能力（独立验证重置码 / 无参解绑）必须显式 reject，绝不静默成功；
 * 2) 解绑在提供绑定记录 id 时会打到真实路由 /auth/third-party/{id}/unbind/。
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

describe('authApi 缺失能力', () => {
  beforeEach(() => jest.clearAllMocks());

  it('verifyResetCode 明确 reject（后端无独立校验接口）', async () => {
    await expect(authApi.verifyResetCode({ email: 'a@b.com', code: '123456' })).rejects.toThrow(
      /password\/reset/
    );
    expect(apiClient.post).not.toHaveBeenCalled();
  });

  it('unbindWechat 无 bindingId 时 reject 且不发请求', async () => {
    await expect(authApi.unbindWechat()).rejects.toThrow(/第三方绑定记录 id/);
    expect(apiClient.delete).not.toHaveBeenCalled();
  });

  it('unbindWechat 带 bindingId 时请求真实解绑 URL', async () => {
    apiClient.delete.mockResolvedValueOnce({ data: { ok: true } });
    await authApi.unbindWechat(42);
    expect(apiClient.delete).toHaveBeenCalledWith('/auth/third-party/42/unbind/');
  });

  it('unbindQQ 无 bindingId 时 reject', async () => {
    await expect(authApi.unbindQQ()).rejects.toThrow(/第三方绑定记录 id/);
    expect(apiClient.delete).not.toHaveBeenCalled();
  });
});

describe('userApi 缺失能力', () => {
  beforeEach(() => jest.clearAllMocks());

  it('unbindWechat 无 bindingId 时 reject 且不发请求', async () => {
    await expect(userApi.unbindWechat()).rejects.toThrow(/第三方绑定记录 id/);
    expect(apiClient.post).not.toHaveBeenCalled();
  });

  it('unbindQQ 带 bindingId 时请求真实解绑 URL', async () => {
    apiClient.delete.mockResolvedValueOnce({ data: { ok: true } });
    await userApi.unbindQQ(7);
    expect(apiClient.delete).toHaveBeenCalledWith('/auth/third-party/7/unbind/');
  });
});
