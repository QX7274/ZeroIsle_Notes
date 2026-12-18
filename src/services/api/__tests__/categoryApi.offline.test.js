/**
 * 分类 API 离线回退（NA-ORG-16）。
 *
 * 分类页此前直连后端，断网时整页抛错；现在读接口回退 Realm 里的分类，
 * 并把扁平列表组装成树。写接口仍走 apiClient 的离线队列，不在本文件伪造。
 */
jest.mock('../apiClient', () => ({
  __esModule: true,
  default: {get: jest.fn()},
}));

jest.mock('../../network/networkService', () => ({
  networkService: {isOnline: jest.fn()},
}));

jest.mock('../../../adapters', () => ({
  categoryAdapter: {
    getCategories: jest.fn(),
    getCategoryById: jest.fn(),
  },
}));

jest.mock('../../offline/getNotes', () => ({
  resolveLocalOwnerId: jest.fn(async () => 'user-1'),
}));

const instance = require('../apiClient').default;
const {networkService} = require('../../network/networkService');
const {categoryAdapter} = require('../../../adapters');
const {
  buildCategoryTree,
  getCategories,
  getCategoryDetail,
  getCategoryTree,
} = require('../categoryApi');

describe('categoryApi 离线回退（NA-ORG-16）', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  test('离线列表读本地分类，不再抛错', async () => {
    networkService.isOnline.mockReturnValue(false);
    categoryAdapter.getCategories.mockResolvedValue([
      {id: 'c1', name: '工作', parentId: null},
    ]);

    const result = await getCategories({userId: 'user-1'});

    expect(categoryAdapter.getCategories).toHaveBeenCalledWith('user-1', {
      userId: 'user-1',
    });
    expect(result).toEqual({
      success: true,
      data: [{id: 'c1', name: '工作', parentId: null}],
      isOffline: true,
    });
    expect(instance.get).not.toHaveBeenCalled();
  });

  test('离线分类树按 parentId 组装 children', async () => {
    networkService.isOnline.mockReturnValue(false);
    categoryAdapter.getCategories.mockResolvedValue([
      {id: 'root', name: '根', parentId: null},
      {id: 'child', name: '子', parentId: 'root'},
    ]);

    const result = await getCategoryTree();

    expect(result.isOffline).toBe(true);
    expect(result.data).toHaveLength(1);
    expect(result.data[0].id).toBe('root');
    expect(result.data[0].children.map(item => item.id)).toEqual(['child']);
  });

  test('在线请求途中断网时回退本地，不把空列表抛给界面', async () => {
    networkService.isOnline
      .mockReturnValueOnce(true)
      .mockReturnValue(false);
    instance.get.mockRejectedValue(new Error('Network Error'));
    categoryAdapter.getCategories.mockResolvedValue([
      {id: 'c1', name: '工作', parentId: null},
    ]);

    const result = await getCategories();

    expect(result.isOffline).toBe(true);
    expect(result.data).toHaveLength(1);
  });

  test('离线详情读本地单条分类', async () => {
    networkService.isOnline.mockReturnValue(false);
    categoryAdapter.getCategoryById.mockResolvedValue({
      id: 'c1',
      name: '工作',
    });

    await expect(getCategoryDetail('c1')).resolves.toEqual({
      success: true,
      data: {id: 'c1', name: '工作'},
      isOffline: true,
    });
  });

  test('buildCategoryTree 忽略自引用父节点，避免死循环', () => {
    const tree = buildCategoryTree([
      {id: 'a', name: 'A', parentId: 'a'},
      {id: 'b', name: 'B', parentId: 'missing'},
    ]);

    expect(tree.map(node => node.id).sort()).toEqual(['a', 'b']);
  });
});
