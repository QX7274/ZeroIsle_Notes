import apiClient from '../apiClient';
import supportApi from '../supportApi';

jest.mock('../apiClient');

describe('supportApi.submitFeedback', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    apiClient.post.mockResolvedValue({ success: true, data: { id: 'f1' } });
  });

  it('posts to the support feedback endpoint', async () => {
    const result = await supportApi.submitFeedback({
      type: 'bug',
      content: '闪退',
      contact: 'a@b.com',
    });
    expect(apiClient.post).toHaveBeenCalledWith('/support/feedback/', {
      type: 'bug',
      content: '闪退',
      contact: 'a@b.com',
    });
    expect(result.success).toBe(true);
  });
});
