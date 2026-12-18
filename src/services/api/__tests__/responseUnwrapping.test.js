/**
 * 回归：apiClient 正常响应返回裸 payload，业务层不能再次取 `.data`。
 * 覆盖分类、提醒、搜索三个曾因此拿到 undefined 的模块。
 */
jest.mock('../apiClient', () => ({
  __esModule: true,
  default: {get: jest.fn(), post: jest.fn(), put: jest.fn(), delete: jest.fn()},
}));

// categoryApi 增加离线回退后，在线用例需要显式声明在线，避免落到本地适配器。
jest.mock('../../network/networkService', () => ({
  networkService: {isOnline: jest.fn(() => true)},
}));

const api = require('../apiClient').default;
const categoryApi = require('../categoryApi');
const reminderApi = require('../reminderApi');
const searchApi = require('../searchApi');

describe('业务 API 对裸 payload 的解包', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  test('getCategories 返回裸数组而不是 undefined', async () => {
    api.get.mockResolvedValue([{id: 'c1', name: '默认'}]);
    const result = await categoryApi.getCategories();
    expect(result).toEqual({success: true, data: [{id: 'c1', name: '默认'}]});
  });

  test('getCategoryStatistics 返回裸对象', async () => {
    api.get.mockResolvedValue({category_id: 'c1', note_count: 3});
    const result = await categoryApi.getCategoryStatistics('c1');
    expect(result.success).toBe(true);
    expect(result.data.note_count).toBe(3);
  });

  test('getAllReminders 返回裸数组', async () => {
    api.get.mockResolvedValue([{id: 'r1', title: '提醒'}]);
    const result = await reminderApi.getAllReminders();
    expect(result).toEqual({success: true, data: [{id: 'r1', title: '提醒'}]});
  });

  test('search 返回后端裸结果对象', async () => {
    const results = {total: 1, results: [{id: 'n1'}]};
    api.get.mockResolvedValue(results);
    const response = await searchApi.search('关键词');
    expect(response).toEqual({success: true, data: results});
  });
});
