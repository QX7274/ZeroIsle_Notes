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

  test('unwraps an axios-style response', async () => {
    apiClient.post.mockResolvedValue({data: {id: 'g2', name: '新组'}});

    const response = await createGroup({name: '新组'});

    expect(response).toEqual({success: true, data: {id: 'g2', name: '新组'}});
  });

  test('unwraps a {success,data} envelope for member lists', async () => {
    apiClient.get.mockResolvedValue({success: true, data: [{user_id: 'u1'}]});

    const response = await getGroupMembers('g1');

    expect(response).toEqual({success: true, data: [{user_id: 'u1'}]});
  });

  test('delete returns success without a data field', async () => {
    apiClient.delete.mockResolvedValue({});

    const response = await deleteGroup('g1');

    expect(response).toEqual({success: true});
  });
});
