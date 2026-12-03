import apiClient from '../apiClient';
import {
  getUserGroups,
  getGroupDetail,
  createGroup,
  getGroupMembers,
  deleteGroup,
} from '../groupApi';

jest.mock('../apiClient', () => ({
  get: jest.fn(),
  post: jest.fn(),
  patch: jest.fn(),
  delete: jest.fn(),
}));

describe('groupApi response unwrapping', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  test('keeps a raw array payload from the interceptor', async () => {
    apiClient.get.mockResolvedValue([{id: 'g1', name: '组一'}]);

    const response = await getUserGroups();

    expect(response).toEqual({success: true, data: [{id: 'g1', name: '组一'}]});
    expect(apiClient.get).toHaveBeenCalledWith(expect.any(String), expect.any(Object));
  });

  test('keeps a raw object payload from the interceptor', async () => {
    apiClient.get.mockResolvedValue({id: 'g1', name: '组一'});

    const response = await getGroupDetail('g1');

    expect(response).toEqual({success: true, data: {id: 'g1', name: '组一'}});
  });

  test('unwraps a real axios response (wrapped envelope)', async () => {
    apiClient.post.mockResolvedValue({
      data: {id: 'g2', name: '新组'},
      status: 200,
      config: {url: '/groups/'},
    });

    const response = await createGroup({name: '新组'});

    expect(response).toEqual({success: true, data: {id: 'g2', name: '新组'}});
  });

  test('keeps a plain object that happens to have a data field', async () => {
    apiClient.get.mockResolvedValue({id: 'g1', data: {theme: 'dark'}});

    const response = await getGroupMembers('g1');

    expect(response).toEqual({success: true, data: {id: 'g1', data: {theme: 'dark'}}});
  });

  test('delete returns success without a data field', async () => {
    apiClient.delete.mockResolvedValue({});

    const response = await deleteGroup('g1');

    expect(response).toEqual({success: true});
  });
});
